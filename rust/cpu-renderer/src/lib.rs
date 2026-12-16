use std::collections::HashMap;
use std::collections::HashSet;
use std::ffi::OsString;
use std::fs;
use std::io;
use std::io::Write;
use std::path::PathBuf;
use std::str::FromStr;
use std::time::Instant;

use gltf::json::Value;
use image::DynamicImage;
use image::ImageFormat;
use image::Rgba;
use image::RgbaImage;
use nalgebra::Point3;
use nalgebra::Vector2;

mod anchor;
mod sampling;

use crate::anchor::Anchor;
use crate::anchor::FittedView;
use crate::sampling::BrepRenderData;

type Mat4 = nalgebra::Matrix4<f32>;
type Vec3 = nalgebra::Vector3<f32>;

const HELP: &str = r#"Usage:
  render <MODEL.glb> [IMAGE_OPTIONS]

Arguments:
  IMAGE_OPTIONS                    Maximum dimensions using sm1k, md2k, or lg4k (default sm1k)

Options:
  -h, --help                       Print this help

The renderer reads one local Zoo GLB and writes edges.png (x-ray B-rep edges)
and faces.png (flat-colored faces with green mesh silhouettes and blue B-rep
edges) in the current directory. Unused space in the image dimensions is trimmed to leave 5% margins.
Rasterization runs directly on the CPU."#;

const BACKGROUND: Rgba<u8> = Rgba([255, 255, 255, 0]);
const EDGE_COLOR: Rgba<u8> = Rgba([0, 107, 184, 255]);
const SILHOUETTE_COLOR: Rgba<u8> = Rgba([0, 180, 0, 255]);
const LINE_WIDTH: f32 = 2.5;
const FRAME_PADDING: f32 = 0.05;
// Zoo exports geometry in metres. One displayed millimetre occupies one world unit.
const WORLD_SCALE: f32 = 1_000.0;

/// Presets for the maximum dimensions of the output image.
#[derive(Default, Debug)]
pub enum ImageOptions {
    #[default]
    Sm1k,
    Md2k,
    Lg4k,
}

impl ImageOptions {
    fn size(&self) -> ImageSize {
        match self {
            Self::Sm1k => ImageSize { x: 1024, y: 1024 },
            Self::Md2k => ImageSize { x: 2048, y: 2048 },
            Self::Lg4k => ImageSize { x: 4096, y: 4096 },
        }
    }
}

impl FromStr for ImageOptions {
    type Err = String;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value.to_ascii_lowercase().as_str() {
            "sm1k" => Ok(Self::Sm1k),
            "md2k" => Ok(Self::Md2k),
            "lg4k" => Ok(Self::Lg4k),
            _ => Err(format!("unknown image preset {value:?} (expected sm1k, md2k, or lg4k)")),
        }
    }
}

#[derive(Debug)]
struct ImageSize {
    pub x: u32,
    pub y: u32,
}

#[derive(Debug)]
struct BatchRenderOptions {
    glb: PathBuf,
    image_options: ImageOptions,
}

struct KittyCadExtras<'a>(&'a serde_json::Map<String, Value>);

impl<'a> KittyCadExtras<'a> {
    fn from_extras(extras: &'a Value) -> Option<Self> {
        extras.get("KITTYCAD")?.as_object().map(Self)
    }
}

struct LoadedGlb {
    gltf: gltf::Gltf,
    edges: BrepRenderData,
    anchors: Vec<Anchor>,
}

/// Render a Zoo GLB with flat-colored faces, green mesh silhouettes and blue
/// depth-aware B-rep edges, without reading or writing files. The image fits
/// within the selected preset, trimming unused space to leave five percent margins.
///
/// Returns an error if the GLB or its required Zoo B-rep data cannot be parsed
/// or rendered.
pub fn render(glb: &[u8], image_options: ImageOptions) -> Result<DynamicImage, String> {
    let image_size = image_options.size();
    let model = LoadedGlb::parse(glb, io::sink())?;
    let view = model.view(image_size)?;
    model.render_image(&view).map(DynamicImage::ImageRgba8)
}

fn current_scene(document: &gltf::Document) -> Result<gltf::Scene<'_>, String> {
    document
        .default_scene()
        .or_else(|| document.scenes().next())
        .ok_or_else(|| "exported GLB has no scene".to_string())
}

struct SceneObjects(HashSet<(&'static str, usize)>);

impl SceneObjects {
    fn new(scene: gltf::Scene<'_>) -> Self {
        let mut objects = HashSet::from([("scenes", scene.index())]);
        let mut pending: Vec<_> = scene.nodes().collect();
        while let Some(node) = pending.pop() {
            if !objects.insert(("nodes", node.index())) {
                continue;
            }
            pending.extend(node.children());
            if let Some(solid) = node.solid() {
                objects.insert(("solids", solid.index()));
            }
            if let Some(mesh) = node.mesh()
                && objects.insert(("meshes", mesh.index()))
            {
                for primitive in mesh.primitives() {
                    if let Some(index) = primitive.material().index() {
                        objects.insert(("materials", index));
                    }
                }
            }
        }
        Self(objects)
    }

    fn contains_extras(&self, path: &str) -> bool {
        let mut parts = path.trim_start_matches('/').split('/');
        let collection = match parts.next() {
            Some("extras" | "asset") => return true,
            Some("extensions") => match (parts.next(), parts.next()) {
                (Some("KITTYCAD_boundary_representation"), Some("solids")) => "solids",
                (_, Some("extras")) => return true,
                _ => return false,
            },
            Some(collection) => collection,
            None => return false,
        };
        parts
            .next()
            .and_then(|index| index.parse().ok())
            .is_some_and(|index| self.0.contains(&(collection, index)))
    }
}

impl LoadedGlb {
    fn parse(glb: &[u8], mut extras_output: impl Write) -> Result<Self, String> {
        let mut gltf =
            gltf::Gltf::from_slice(glb).map_err(|error| format!("could not read B-rep data from GLB: {error}"))?;
        let objects = SceneObjects::new(current_scene(&gltf)?);
        let root = gltf.document.into_json();
        let json = root
            .to_value()
            .map_err(|error| format!("could not inspect GLB extras: {error}"))?;
        let mut anchors = Vec::new();
        visit_extras(&json, "", &mut |path, extras| {
            writeln!(extras_output, "GLB extras at {path} = {extras}")
                .map_err(|error| format!("could not report GLB extras: {error}"))?;
            let Some(metadata) = KittyCadExtras::from_extras(extras) else {
                return Ok(());
            };
            if !objects.contains_extras(path) {
                return Ok(());
            }
            anchors.extend(
                Anchor::from_extras(metadata).map_err(|error| format!("could not read anchors at {path}: {error}"))?,
            );
            Ok(())
        })?;
        gltf.document = gltf::Document::from_json_without_validation(root);
        let edges = BrepRenderData::from_document(&gltf.document)
            .map_err(|error| format!("could not sample B-rep data from GLB: {error}"))?;
        Ok(Self { gltf, edges, anchors })
    }

    fn view(&self, size: ImageSize) -> Result<FittedView, String> {
        let blob = self
            .gltf
            .blob
            .as_deref()
            .ok_or_else(|| "exported GLB has no binary mesh buffer".to_string())?;
        let points = mesh_positions(current_scene(&self.gltf)?, blob)?;
        ViewProjection::fit(
            self.edges.edge_polylines.iter().flatten().copied().chain(points),
            &self.anchors,
            size.x,
            size.y,
        )
    }

    fn render_image(&self, fitted: &FittedView) -> Result<RgbaImage, String> {
        let view = fitted.projection();
        let mut face_pass = render_faces(&self.gltf, view)?;
        draw_silhouettes(&mut face_pass);
        draw_depth_tested_edges(&mut face_pass, &self.edges, view);
        fitted.draw_anchors(&mut face_pass.image);
        Ok(face_pass.image)
    }
}

fn visit_extras(
    json: &Value,
    path: &str,
    visit: &mut impl FnMut(&str, &Value) -> Result<(), String>,
) -> Result<(), String> {
    match json {
        Value::Object(fields) => {
            for (key, value) in fields {
                if key == "extras" {
                    visit(&format!("{path}/extras"), value)?;
                } else if value.is_object() || value.is_array() {
                    let path = format!("{path}/{}", key.replace('~', "~0").replace('/', "~1"));
                    visit_extras(value, &path, visit)?;
                }
            }
        }
        Value::Array(items) => {
            for (index, value) in items.iter().enumerate() {
                if value.is_object() || value.is_array() {
                    visit_extras(value, &format!("{path}/{index}"), visit)?;
                }
            }
        }
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => {}
    }
    Ok(())
}

fn save(image: DynamicImage, name: &str) -> Result<(), String> {
    let name = format!("{name}.png");
    image
        .save_with_format(&name, ImageFormat::Png)
        .map_err(|error| format!("could not save {name}: {error}"))
}

pub fn render_from_disk(args: Vec<OsString>) -> Result<(), String> {
    let Some(options) = parse_args(args)? else {
        println!("{HELP}");
        return Ok(());
    };
    let bytes = fs::read(&options.glb).map_err(|error| format!("could not read {}: {error}", options.glb.display()))?;
    let model = LoadedGlb::parse(&bytes, io::stderr().lock())?;
    let image_size = options.image_options.size();

    let render_started = Instant::now();
    let view = model.view(image_size)?;
    save(render_edges(&model.edges, &view).into(), "edges")?;
    save(model.render_image(&view)?.into(), "faces")?;

    let render_time = render_started.elapsed();

    println!("renders saved. total rendering time {}", render_time.as_secs_f32());
    Ok(())
}

#[derive(Clone, Copy)]
struct ViewProjection {
    center: Vec3,
    forward: Vec3,
    right: Vec3,
    up: Vec3,
    scale: f32,
    viewport: Viewport,
}

#[derive(Clone, Copy)]
struct Viewport {
    width: u32,
    height: u32,
    midpoint: Vector2<f32>,
    axis_length: f32,
    axis_width: f32,
    axis_gap: f32,
}

#[derive(Clone, Copy)]
struct ScreenPoint {
    x: f32,
    y: f32,
    depth: f32,
}

struct FacePass {
    image: RgbaImage,
    depth: Vec<f32>,
    depth_tolerance: f32,
    silhouettes: Vec<[ScreenPoint; 2]>,
}

// Weld identical positions across primitive, normal and UV seams within a mesh.
// Keep separate node instances independent, even when they overlap in space.
type PositionKey = [u32; 3];

fn position_key(position: Vec3) -> PositionKey {
    let position: [f32; 3] = position.into();
    position.map(|value| if value == 0.0 { 0 } else { value.to_bits() })
}

struct MeshEdge {
    points: [ScreenPoint; 2],
    face_count: usize,
    // Bit flags: front = 1, back = 2, edge-on = 4.
    facings: u8,
}

#[derive(Default)]
struct MeshEdges {
    edges: HashMap<[PositionKey; 2], MeshEdge>,
}

impl MeshEdges {
    fn add_triangle(&mut self, positions: [Vec3; 3], triangle: &ScreenTriangle) {
        if (positions[1] - positions[0])
            .cross(&(positions[2] - positions[0]))
            .norm_squared()
            == 0.0
        {
            return;
        }
        let ScreenTriangle { points, area } = *triangle;
        let facing = if area > f32::EPSILON {
            1
        } else if area < -f32::EPSILON {
            2
        } else {
            4
        };
        let keys = positions.map(position_key);
        for [a, b] in [[0, 1], [1, 2], [2, 0]] {
            let mut key = [keys[a], keys[b]];
            key.sort_unstable();
            let edge = self.edges.entry(key).or_insert(MeshEdge {
                points: [points[a], points[b]],
                face_count: 0,
                facings: 0,
            });
            edge.face_count += 1;
            edge.facings |= facing;
        }
    }

    fn into_silhouettes(self) -> impl Iterator<Item = [ScreenPoint; 2]> {
        self.edges.into_values().filter_map(|edge| {
            // Include open boundaries and edges separating different facings,
            // including a face viewed exactly edge-on. Suppress interior edges.
            (edge.face_count == 1 || edge.facings.count_ones() > 1).then_some(edge.points)
        })
    }
}

struct ScreenTriangle {
    points: [ScreenPoint; 3],
    area: f32,
}

impl From<[ScreenPoint; 3]> for ScreenTriangle {
    fn from(points: [ScreenPoint; 3]) -> Self {
        let [a, b, c] = points;
        let area = (c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x);
        Self { points, area }
    }
}

fn draw_silhouettes(pass: &mut FacePass) {
    for &[start, end] in &pass.silhouettes {
        draw_depth_tested_line(
            &mut pass.image,
            &pass.depth,
            start,
            end,
            pass.depth_tolerance,
            LINE_WIDTH,
            SILHOUETTE_COLOR,
        );
    }
}

impl ViewProjection {
    #[cfg(test)]
    fn from_points(points: impl IntoIterator<Item = Vec3>, width: u32, height: u32) -> Result<Self, String> {
        Ok(Self::fit(points, &[], width, height)?.projection())
    }

    fn fit(
        points: impl IntoIterator<Item = Vec3>,
        anchors: &[Anchor],
        width: u32,
        height: u32,
    ) -> Result<FittedView, String> {
        if width == 0 || height == 0 {
            return Err("render dimensions must be nonzero".into());
        }
        // Match the interactive three-quarter view, but fit the visible bounds.
        // Multiplying by the reciprocal preserves the camera's existing rounding.
        let normalize = |direction: Vec3| direction * (1.0 / direction.norm());
        let forward = -normalize(Vec3::new(1.0, 0.8, 1.5));
        let right = normalize(forward.cross(&Vec3::y()));
        let up = normalize(right.cross(&forward));
        let mut points = points.into_iter();
        let mut locations = anchors.iter().map(|anchor| anchor.world_location().cast::<f32>());
        let origin = points
            .next()
            .or_else(|| locations.clone().next())
            .ok_or_else(|| "model contains no renderable geometry".to_string())?;
        if !origin.iter().all(|coordinate| coordinate.is_finite()) {
            return Err("model contains non-finite geometry".into());
        }
        // Relative coordinates reduce cancellation for translated models.
        let extend = |(min, max): (Vec3, Vec3), point: Vec3| {
            let relative = point - origin;
            let projected = Vec3::new(relative.dot(&right), relative.dot(&up), relative.dot(&forward));
            if !projected.iter().all(|coordinate| coordinate.is_finite()) {
                return Err("model contains non-finite geometry".to_string());
            }
            Ok((min.inf(&projected), max.sup(&projected)))
        };
        let (anchor_min, anchor_max) =
            locations.try_fold((Vec3::repeat(f32::INFINITY), Vec3::repeat(f32::NEG_INFINITY)), extend)?;
        let (minimum, maximum) =
            points.try_fold((anchor_min.inf(&Vec3::zeros()), anchor_max.sup(&Vec3::zeros())), extend)?;
        let midpoint = minimum * 0.5 + maximum * 0.5;
        let extent = maximum - minimum;
        // Reserve five percent on each side, plus half a stroke so its outside
        // edge stays within the padded rectangle. Degenerate axes do not limit fit.
        let available_width = libm::fmaxf(width as f32 * (1.0 - 2.0 * FRAME_PADDING) - LINE_WIDTH, 1.0);
        let available_height = libm::fmaxf(height as f32 * (1.0 - 2.0 * FRAME_PADDING) - LINE_WIDTH, 1.0);
        let scale = libm::fminf(
            available_width / libm::fmaxf(extent.x, f32::EPSILON),
            available_height / libm::fmaxf(extent.y, f32::EPSILON),
        );
        // Keep the fitted scale, then trim each axis to the geometry plus its
        // stroke and proportional padding. Round up to avoid clipping a margin.
        let trimmed_size = |extent: f32, maximum: u32| {
            libm::ceilf((extent * scale + LINE_WIDTH) / (1.0 - 2.0 * FRAME_PADDING)).clamp(1.0, maximum as f32) as u32
        };
        let crop = ImageSize {
            x: trimmed_size(extent.x, width),
            y: trimmed_size(extent.y, height),
        };
        let center = origin + right * midpoint.x + up * midpoint.y + forward * midpoint.z;
        let viewport = if anchors.is_empty() {
            Viewport::new(crop.x, crop.y)
        } else {
            let farthest = (midpoint - anchor_min).sup(&(anchor_max - midpoint));
            Viewport::fit(crop, ImageSize { x: width, y: height }, farthest.xy() * scale)
        };
        Ok(Self {
            center,
            forward,
            right,
            up,
            scale,
            viewport,
        }
        .fit_anchors(anchors))
    }

    fn project(self, point: Vec3) -> ScreenPoint {
        let relative = point - self.center;
        ScreenPoint {
            x: self.viewport.midpoint.x + relative.dot(&self.right) * self.scale,
            y: self.viewport.midpoint.y - relative.dot(&self.up) * self.scale,
            depth: relative.dot(&self.forward),
        }
    }
}

// Include transformed face vertices as well as B-rep edges: curved silhouettes
// can extend beyond their analytic boundary curves in the chosen view.
fn mesh_positions(scene: gltf::Scene<'_>, blob: &[u8]) -> Result<Vec<Vec3>, String> {
    let mut points = Vec::new();
    let mut pending: Vec<_> = scene.nodes().map(|node| (node, Mat4::identity())).collect();
    while let Some((node, parent_transform)) = pending.pop() {
        let world_transform = parent_transform * Mat4::from_column_slice(node.transform().matrix().as_flattened());
        if let Some(mesh) = node.mesh() {
            for primitive in mesh.primitives() {
                if primitive.mode() != gltf::mesh::Mode::Triangles || material_color(primitive.material())[3] == 0 {
                    continue;
                }
                let reader = primitive.reader(|buffer| match buffer.source() {
                    gltf::buffer::Source::Bin => Some(blob),
                    gltf::buffer::Source::Uri(_) => None,
                });
                let positions = reader
                    .read_positions()
                    .ok_or_else(|| "GLB mesh primitive has no positions".to_string())?
                    .collect::<Vec<_>>();
                let transform = |position| {
                    world_transform
                        .transform_point(&Point3::from(Vec3::from(position)))
                        .coords
                        * WORLD_SCALE
                };
                if let Some(indices) = reader.read_indices() {
                    for index in indices.into_u32() {
                        let position = positions
                            .get(index as usize)
                            .ok_or_else(|| "GLB mesh primitive contains an invalid index".to_string())?;
                        points.push(transform(*position));
                    }
                } else {
                    points.extend(positions.into_iter().map(transform));
                }
            }
        }
        pending.extend(node.children().map(|child| (child, world_transform)));
    }
    Ok(points)
}

fn render_edges(data: &BrepRenderData, fitted: &FittedView) -> RgbaImage {
    let view = fitted.projection();
    let mut image = RgbaImage::from_pixel(view.viewport.width, view.viewport.height, BACKGROUND);
    draw_edges(&mut image, data, view);
    fitted.draw_anchors(&mut image);
    image
}

fn draw_edges(image: &mut RgbaImage, data: &BrepRenderData, view: ViewProjection) {
    for polyline in &data.edge_polylines {
        for segment in polyline.windows(2) {
            let start = view.project(segment[0]);
            let end = view.project(segment[1]);
            draw_line(
                image,
                (start.x, start.y),
                (end.x, end.y),
                LINE_WIDTH,
                EDGE_COLOR,
                LineCap::Round,
            );
        }
    }
}

fn draw_depth_tested_edges(pass: &mut FacePass, data: &BrepRenderData, view: ViewProjection) {
    for polyline in &data.edge_polylines {
        for segment in polyline.windows(2) {
            draw_depth_tested_line(
                &mut pass.image,
                &pass.depth,
                view.project(segment[0]),
                view.project(segment[1]),
                pass.depth_tolerance,
                LINE_WIDTH,
                EDGE_COLOR,
            );
        }
    }
}

fn render_faces(gltf: &gltf::Gltf, view: ViewProjection) -> Result<FacePass, String> {
    let blob = gltf
        .blob
        .as_deref()
        .ok_or_else(|| "exported GLB has no binary mesh buffer".to_string())?;
    let mut pass = FacePass {
        image: RgbaImage::from_pixel(view.viewport.width, view.viewport.height, BACKGROUND),
        depth: vec![f32::INFINITY; view.viewport.width as usize * view.viewport.height as usize],
        // Allow for differences between analytic edges and the tessellated mesh.
        depth_tolerance: 3.0 / view.scale,
        silhouettes: Vec::new(),
    };
    for node in current_scene(gltf)?.nodes() {
        rasterize_node(node, Mat4::identity(), blob, view, &mut pass)?;
    }
    Ok(pass)
}

fn rasterize_node(
    node: gltf::Node<'_>,
    parent_transform: Mat4,
    blob: &[u8],
    view: ViewProjection,
    pass: &mut FacePass,
) -> Result<(), String> {
    let local_transform = Mat4::from_column_slice(node.transform().matrix().as_flattened());
    let world_transform = parent_transform * local_transform;
    if let Some(mesh) = node.mesh() {
        let mut mesh_edges = MeshEdges::default();
        for primitive in mesh.primitives() {
            if primitive.mode() != gltf::mesh::Mode::Triangles {
                continue;
            }
            let reader = primitive.reader(|buffer| match buffer.source() {
                gltf::buffer::Source::Bin => Some(blob),
                gltf::buffer::Source::Uri(_) => None,
            });
            let positions = reader
                .read_positions()
                .ok_or_else(|| "GLB mesh primitive has no positions".to_string())?
                .map(Vec3::from)
                .collect::<Vec<_>>();
            // Match the millimetre-sized world units used by B-rep geometry.
            let projected = positions
                .iter()
                .map(|&position| {
                    view.project(world_transform.transform_point(&Point3::from(position)).coords * WORLD_SCALE)
                })
                .collect::<Vec<_>>();
            let indices = reader
                .read_indices()
                .map(|indices| indices.into_u32().collect::<Vec<_>>())
                .unwrap_or_else(|| (0..positions.len() as u32).collect());
            let color = material_color(primitive.material());
            for &[a, b, c] in indices.as_chunks::<3>().0 {
                let indices = [a as usize, b as usize, c as usize];
                if indices.iter().any(|&index| index >= positions.len()) {
                    return Err("GLB mesh primitive contains an invalid index".into());
                }
                if color[3] == 0 {
                    continue;
                }
                let triangle = ScreenTriangle::from(indices.map(|index| projected[index]));
                draw_triangle(&mut pass.image, &mut pass.depth, &triangle, color);
                mesh_edges.add_triangle(indices.map(|index| positions[index]), &triangle);
            }
        }
        pass.silhouettes.extend(mesh_edges.into_silhouettes());
    }
    for child in node.children() {
        rasterize_node(child, world_transform, blob, view, pass)?;
    }
    Ok(())
}

fn material_color(material: gltf::Material<'_>) -> Rgba<u8> {
    let [red, green, blue, alpha] = material.pbr_metallic_roughness().base_color_factor();
    let alpha = match material.alpha_mode() {
        gltf::material::AlphaMode::Opaque => 1.0,
        gltf::material::AlphaMode::Mask => {
            if alpha < material.alpha_cutoff().unwrap_or(0.5) {
                0.0
            } else {
                1.0
            }
        }
        gltf::material::AlphaMode::Blend => alpha,
    };
    // PNG stores straight alpha: only RGB channels use the sRGB transfer function.
    Rgba([
        linear_to_srgb_u8(red),
        linear_to_srgb_u8(green),
        linear_to_srgb_u8(blue),
        libm::roundf(alpha.clamp(0.0, 1.0) * 255.0) as u8,
    ])
}

fn linear_to_srgb_u8(linear: f32) -> u8 {
    let linear = linear.clamp(0.0, 1.0);
    let srgb = if linear <= 0.003_130_8 {
        linear * 12.92
    } else {
        1.055 * libm::powf(linear, 1.0 / 2.4) - 0.055
    };
    libm::roundf(srgb * 255.0) as u8
}

fn draw_triangle(image: &mut RgbaImage, depth_buffer: &mut [f32], triangle: &ScreenTriangle, color: Rgba<u8>) {
    // Fully transparent fragments must not hide faces or edges behind them.
    if color[3] == 0 {
        return;
    }
    let edge = |a: ScreenPoint, b: ScreenPoint, x: f32, y: f32| (x - a.x) * (b.y - a.y) - (y - a.y) * (b.x - a.x);
    let ScreenTriangle { points, area } = *triangle;
    if libm::fabsf(area) <= f32::EPSILON {
        return;
    }
    // glTF front faces wind counterclockwise. Projection flips Y, so this
    // edge function gives front faces positive area and backfaces negative area.
    let color = if area < 0.0 { Rgba([0, 213, 255, 255]) } else { color };
    let max_pixel_x = image.width().saturating_sub(1) as f32;
    let max_pixel_y = image.height().saturating_sub(1) as f32;
    let min_x = libm::floorf(points.iter().map(|point| point.x).fold(f32::INFINITY, libm::fminf))
        .clamp(0.0, max_pixel_x) as u32;
    let max_x = libm::ceilf(points.iter().map(|point| point.x).fold(f32::NEG_INFINITY, libm::fmaxf))
        .clamp(0.0, max_pixel_x) as u32;
    let min_y = libm::floorf(points.iter().map(|point| point.y).fold(f32::INFINITY, libm::fminf))
        .clamp(0.0, max_pixel_y) as u32;
    let max_y = libm::ceilf(points.iter().map(|point| point.y).fold(f32::NEG_INFINITY, libm::fmaxf))
        .clamp(0.0, max_pixel_y) as u32;
    let sign = libm::copysignf(1.0, area);
    let inverse_area = 1.0 / area;

    for y in min_y..=max_y {
        for x in min_x..=max_x {
            let px = x as f32 + 0.5;
            let py = y as f32 + 0.5;
            let w0 = edge(points[1], points[2], px, py);
            let w1 = edge(points[2], points[0], px, py);
            let w2 = edge(points[0], points[1], px, py);
            if w0 * sign < 0.0 || w1 * sign < 0.0 || w2 * sign < 0.0 {
                continue;
            }
            let z = (w0 * points[0].depth + w1 * points[1].depth + w2 * points[2].depth) * inverse_area;
            let offset = y as usize * image.width() as usize + x as usize;
            if z < depth_buffer[offset] {
                depth_buffer[offset] = z;
                image.put_pixel(x, y, color);
            }
        }
    }
}

enum LineCap {
    Round,
    Butt,
}

fn draw_line(
    image: &mut RgbaImage,
    start: (f32, f32),
    end: (f32, f32),
    line_width: f32,
    color: Rgba<u8>,
    cap: LineCap,
) {
    let dx = end.0 - start.0;
    let dy = end.1 - start.1;
    let length_squared = dx * dx + dy * dy;
    if matches!(cap, LineCap::Butt) && length_squared <= f32::EPSILON {
        return;
    }
    let radius = line_width * 0.5;
    let min_x = libm::fmaxf(libm::floorf(libm::fminf(start.0, end.0) - radius), 0.0) as u32;
    let max_x = libm::fminf(
        libm::ceilf(libm::fmaxf(start.0, end.0) + radius),
        image.width().saturating_sub(1) as f32,
    ) as u32;
    let min_y = libm::fmaxf(libm::floorf(libm::fminf(start.1, end.1) - radius), 0.0) as u32;
    let max_y = libm::fminf(
        libm::ceilf(libm::fmaxf(start.1, end.1) + radius),
        image.height().saturating_sub(1) as f32,
    ) as u32;

    for y in min_y..=max_y {
        for x in min_x..=max_x {
            let px = x as f32 + 0.5;
            let py = y as f32 + 0.5;
            let t = if length_squared > f32::EPSILON {
                ((px - start.0) * dx + (py - start.1) * dy) / length_squared
            } else {
                0.0
            };
            let t = match cap {
                LineCap::Round => t.clamp(0.0, 1.0),
                LineCap::Butt if (0.0..=1.0).contains(&t) => t,
                LineCap::Butt => continue,
            };
            let closest_x = start.0 + t * dx;
            let closest_y = start.1 + t * dy;
            let offset_x = px - closest_x;
            let offset_y = py - closest_y;
            let distance_squared = offset_x * offset_x + offset_y * offset_y;
            if distance_squared > radius * radius {
                continue;
            }
            image.put_pixel(x, y, color);
        }
    }
}

fn draw_depth_tested_line(
    image: &mut RgbaImage,
    depth_buffer: &[f32],
    start: ScreenPoint,
    end: ScreenPoint,
    depth_tolerance: f32,
    line_width: f32,
    color: Rgba<u8>,
) {
    let dx = end.x - start.x;
    let dy = end.y - start.y;
    let length_squared = dx * dx + dy * dy;
    let radius = line_width * 0.5;
    let min_x = libm::fmaxf(libm::floorf(libm::fminf(start.x, end.x) - radius), 0.0) as u32;
    let max_x = libm::fminf(
        libm::ceilf(libm::fmaxf(start.x, end.x) + radius),
        image.width().saturating_sub(1) as f32,
    ) as u32;
    let min_y = libm::fmaxf(libm::floorf(libm::fminf(start.y, end.y) - radius), 0.0) as u32;
    let max_y = libm::fminf(
        libm::ceilf(libm::fmaxf(start.y, end.y) + radius),
        image.height().saturating_sub(1) as f32,
    ) as u32;

    for y in min_y..=max_y {
        for x in min_x..=max_x {
            let px = x as f32 + 0.5;
            let py = y as f32 + 0.5;
            let t = if length_squared > f32::EPSILON {
                (((px - start.x) * dx + (py - start.y) * dy) / length_squared).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let edge_depth = start.depth + (end.depth - start.depth) * t;
            let offset = y as usize * image.width() as usize + x as usize;
            if edge_depth > depth_buffer[offset] + depth_tolerance {
                continue;
            }
            let closest_x = start.x + t * dx;
            let closest_y = start.y + t * dy;
            let offset_x = px - closest_x;
            let offset_y = py - closest_y;
            let distance_squared = offset_x * offset_x + offset_y * offset_y;
            if distance_squared > radius * radius {
                continue;
            }
            image.put_pixel(x, y, color);
        }
    }
}

fn parse_args(args: Vec<OsString>) -> Result<Option<BatchRenderOptions>, String> {
    if args.len() == 1 && (args[0] == "-h" || args[0] == "--help") {
        return Ok(None);
    }
    if !(1..=2).contains(&args.len()) {
        return Err(format!(
            "expected a GLB path optionally followed by an image preset\n\n{HELP}"
        ));
    }
    let glb = PathBuf::from(&args[0]);
    if !glb.extension().is_some_and(|extension| extension == "glb") {
        return Err(format!("input must be a .glb file: {}", glb.display()));
    }
    let image_options = if let Some(value) = args.get(1) {
        let value = value.to_str().ok_or("image preset must be valid UTF-8")?;
        value.parse()?
    } else {
        ImageOptions::default()
    };
    Ok(Some(BatchRenderOptions { glb, image_options }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn silhouette_view() -> ViewProjection {
        ViewProjection::front_view(32, 32)
    }

    impl ViewProjection {
        pub(super) fn front_view(width: u32, height: u32) -> Self {
            Self {
                center: Vec3::zeros(),
                forward: -Vec3::z(),
                right: Vec3::x(),
                up: Vec3::y(),
                scale: 1.0,
                viewport: Viewport::new(width, height),
            }
        }
    }

    // Each triangle has its own accessor and primitive, as with exported seams.
    fn triangle_glb(triangles: &[[Vec3; 3]], alpha: f32, nodes: &str) -> Vec<u8> {
        let bin: Vec<u8> = triangles
            .iter()
            .flatten()
            .flat_map(|point| point.iter().copied().flat_map(f32::to_le_bytes))
            .collect();
        let accessors = (0..triangles.len()).map(|i| format!(
            r#"{{"bufferView":0,"byteOffset":{},"componentType":5126,"count":3,"type":"VEC3","min":[-1,-1,-1],"max":[1,1,1]}}"#, i * 36
        )).collect::<Vec<_>>().join(",");
        let primitives = (0..triangles.len())
            .map(|i| format!(r#"{{"attributes":{{"POSITION":{i}}},"material":0}}"#))
            .collect::<Vec<_>>()
            .join(",");
        let json = format!(
            r#"{{"asset":{{"version":"2.0"}},"buffers":[{{"byteLength":{}}}],"bufferViews":[{{"buffer":0,"byteLength":{}}}],"accessors":[{accessors}],"materials":[{{"alphaMode":"BLEND","pbrMetallicRoughness":{{"baseColorFactor":[1,0,0,{alpha}]}}}}],"meshes":[{{"primitives":[{primitives}]}}],"nodes":[{nodes}],"scenes":[{{"nodes":[0]}}],"scene":0}}"#,
            bin.len(),
            bin.len()
        );
        gltf::binary::Glb {
            header: gltf::binary::Header {
                magic: *b"glTF",
                version: 2,
                length: 0,
            },
            json: json.into_bytes().into(),
            bin: Some(bin.into()),
        }
        .to_vec()
        .unwrap()
    }

    fn square_triangles() -> [[Vec3; 3]; 2] {
        let a = Vec3::new(-0.01, -0.01, 0.0);
        let b = Vec3::new(0.01, -0.01, 0.0);
        let c = Vec3::new(0.01, 0.01, 0.0);
        let d = Vec3::new(-0.01, 0.01, -0.0);
        [[a, b, c], [a, c, d]]
    }

    fn assert_padded_fit(view: ViewProjection, points: &[Vec3]) {
        let mut min_x = f32::INFINITY;
        let mut max_x = f32::NEG_INFINITY;
        let mut min_y = f32::INFINITY;
        let mut max_y = f32::NEG_INFINITY;
        for &point in points {
            let point = view.project(point);
            min_x = libm::fminf(min_x, point.x);
            max_x = libm::fmaxf(max_x, point.x);
            min_y = libm::fminf(min_y, point.y);
            max_y = libm::fmaxf(max_y, point.y);
        }
        let padding_x = view.viewport.width as f32 * FRAME_PADDING + LINE_WIDTH * 0.5;
        let padding_y = view.viewport.height as f32 * FRAME_PADDING + LINE_WIDTH * 0.5;
        assert!(
            libm::fabsf(min_x + max_x - view.viewport.width as f32) < 0.1,
            "horizontal centering"
        );
        assert!(
            libm::fabsf(min_y + max_y - view.viewport.height as f32) < 0.1,
            "vertical centering"
        );
        assert!(min_x >= padding_x - 0.1 && min_y >= padding_y - 0.1, "minimum padding");
        assert!(
            libm::fabsf(min_x - padding_x) < 0.6 && libm::fabsf(min_y - padding_y) < 0.6,
            "five percent margins on both axes, allowing pixel rounding"
        );
    }

    #[test]
    fn framing_fits_projected_bounds_at_different_aspect_ratios() {
        // Asymmetric shapes expose the difference between 3D and screen centering.
        let shape = [Vec3::zeros(), Vec3::x(), Vec3::y() * 0.4, Vec3::new(0.2, 0.1, 1.5)];
        for (width, height) in [(1280, 720), (720, 1280), (512, 512)] {
            for stretch in [Vec3::repeat(1.0), Vec3::new(20.0, 1.0, 1.0), Vec3::new(1.0, 20.0, 1.0)] {
                for angle in [0.0, 0.7, 1.5] {
                    let transform = Mat4::new_rotation(Vec3::y() * angle);
                    let points = shape.map(|p| {
                        transform
                            .transform_point(&Point3::from(p.component_mul(&stretch)))
                            .coords
                            + Vec3::new(100.0, -20.0, 7.0)
                    });
                    let view = ViewProjection::from_points(points, width, height).unwrap();
                    assert_padded_fit(view, &points);
                    assert!(view.viewport.width <= width && view.viewport.height <= height);
                    assert!(view.viewport.width == width || view.viewport.height == height);
                }
            }
        }
    }

    #[test]
    fn framing_trims_wide_tall_and_square_views_within_default_size() {
        let basis = ViewProjection::from_points([Vec3::zeros(), Vec3::repeat(1.0)], 1024, 1024).unwrap();
        let options = ImageOptions::default();
        for (horizontal, vertical) in [(4.0, 1.0), (1.0, 4.0), (1.0, 1.0), (1000.0, 0.01)] {
            let points = [
                -basis.right * horizontal - basis.up * vertical,
                basis.right * horizontal + basis.up * vertical,
            ];
            let view = ViewProjection::from_points(points, options.size().x, options.size().y).unwrap();
            assert_padded_fit(view, &points);
            assert_eq!(view.viewport.width.max(view.viewport.height), 1024);
            if horizontal > vertical {
                assert!(view.viewport.width > view.viewport.height);
            } else if horizontal < vertical {
                assert!(view.viewport.height > view.viewport.width);
            } else {
                assert_eq!((view.viewport.width, view.viewport.height), (1024, 1024));
            }
        }
    }

    #[test]
    fn framing_is_independent_of_camera_depth_extent() {
        let basis = ViewProjection::from_points([Vec3::zeros(), Vec3::repeat(1.0)], 1280, 720).unwrap();
        for depth in [0.0, 10.0, 100.0] {
            let points = [
                -basis.right - basis.up,
                basis.right + basis.up + basis.forward * depth,
                basis.right - basis.up,
            ];
            let view = ViewProjection::from_points(points, 1280, 720).unwrap();
            assert_padded_fit(view, &points);
            assert!(libm::fabsf(view.scale - (720.0 * 0.9 - LINE_WIDTH) * 0.5) < 0.1);
        }
    }

    #[test]
    fn framing_includes_transformed_mesh_silhouettes_and_brep_geometry() {
        let triangles = square_triangles();
        let nodes = r#"{"translation":[0.04,0,0],"children":[1]},{"mesh":0,"translation":[0,0,0.02],"scale":[2,1,1]}"#;
        let model_with_alpha = |alpha| LoadedGlb {
            gltf: gltf::Gltf::from_slice(&triangle_glb(&triangles, alpha, nodes)).unwrap(),
            edges: BrepRenderData {
                edge_polylines: vec![vec![Vec3::zeros(), Vec3::new(0.0, 30.0, 0.0)]],
            },
            anchors: Vec::new(),
        };

        let opaque = model_with_alpha(1.0);
        let mut points = opaque.edges.edge_polylines[0].clone();
        points.extend(
            triangles
                .into_iter()
                .flatten()
                .map(|p| (p.component_mul(&Vec3::new(2.0, 1.0, 1.0)) + Vec3::new(0.04, 0.0, 0.02)) * 1_000.0),
        );
        let view = opaque.view(ImageSize { x: 1280, y: 720 }).unwrap().projection();
        assert_padded_fit(view, &points);

        let transparent = model_with_alpha(0.0);
        let view = transparent.view(ImageSize { x: 1280, y: 720 }).unwrap().projection();
        assert_padded_fit(view, &transparent.edges.edge_polylines[0]);
    }

    #[test]
    fn framing_handles_points_lines_and_empty_geometry() {
        assert!(ViewProjection::from_points([], 1280, 720).is_err());
        assert!(ViewProjection::from_points([Vec3::repeat(f32::NAN)], 1280, 720).is_err());
        assert!(ViewProjection::from_points([Vec3::zeros()], 0, 720).is_err());
        let point = Vec3::new(10.0, -4.0, 2.0);
        let view = ViewProjection::from_points([point], 1280, 720).unwrap();
        assert!(view.scale.is_finite());
        let projected = view.project(point);
        assert_eq!(
            (projected.x, projected.y),
            (view.viewport.width as f32 * 0.5, view.viewport.height as f32 * 0.5)
        );
        assert_eq!((view.viewport.width, view.viewport.height), (3, 3));
        let points = [-view.right, view.right];
        assert_padded_fit(ViewProjection::from_points(points, 1280, 720).unwrap(), &points);
    }

    #[test]
    fn silhouettes_weld_primitive_seams_and_keep_brep_edges_blue() {
        let bytes = triangle_glb(&square_triangles(), 1.0, r#"{"mesh":0}"#);
        let glb = gltf::Gltf::from_slice(&bytes).unwrap();
        let view = silhouette_view();
        let pass = render_faces(&glb, view).unwrap();
        assert_eq!(pass.silhouettes.len(), 4, "the shared diagonal is not a silhouette");
        let edges = BrepRenderData {
            edge_polylines: vec![vec![Vec3::new(-10.0, -10.0, 0.0), Vec3::new(10.0, -10.0, 0.0)]],
        };
        let model = LoadedGlb {
            gltf: glb,
            edges,
            anchors: Vec::new(),
        };
        let image = model.render_image(&view.fit_anchors(&model.anchors)).unwrap();
        assert_eq!(*image.get_pixel(16, 6), SILHOUETTE_COLOR);
        assert_eq!(*image.get_pixel(16, 26), EDGE_COLOR);
        assert_eq!(*image.get_pixel(16, 16), Rgba([255, 0, 0, 255]));
    }

    #[test]
    fn silhouettes_include_front_back_transitions_and_ignore_degenerate_faces() {
        let view = silhouette_view();
        let triangles = square_triangles();
        for (reverse, expected) in [(false, 4), (true, 5)] {
            let mut mesh = MeshEdges::default();
            for mut triangle in triangles {
                if reverse && triangle[2].x < 0.0 {
                    triangle.swap(1, 2);
                }
                mesh.add_triangle(
                    triangle,
                    &ScreenTriangle::from(triangle.map(|p| view.project(p * 1_000.0))),
                );
            }
            mesh.add_triangle(
                [Vec3::zeros(); 3],
                &ScreenTriangle::from([view.project(Vec3::zeros()); 3]),
            );
            assert_eq!(mesh.into_silhouettes().count(), expected);
        }
    }

    #[test]
    fn transparent_meshes_have_no_silhouettes() {
        let glb = triangle_glb(&square_triangles(), 0.0, r#"{"mesh":0}"#);
        let glb = gltf::Gltf::from_slice(&glb).unwrap();
        let mut pass = render_faces(&glb, silhouette_view()).unwrap();
        assert!(pass.silhouettes.is_empty());
        draw_silhouettes(&mut pass);
        assert!(pass.image.pixels().all(|pixel| *pixel == BACKGROUND));
    }

    #[test]
    fn silhouettes_depth_test_against_later_nodes_and_respect_transforms() {
        // The child instance covers the first instance and is ten units nearer.
        let nodes = r#"{"mesh":0,"children":[1]},{"mesh":0,"translation":[0,0,0.01],"scale":[1.5,1.5,1]}"#;
        let glb = triangle_glb(&square_triangles(), 1.0, nodes);
        let glb = gltf::Gltf::from_slice(&glb).unwrap();
        let view = silhouette_view();
        let mut pass = render_faces(&glb, view).unwrap();
        assert_eq!(pass.silhouettes.len(), 8);
        draw_silhouettes(&mut pass);
        assert_eq!(*pass.image.get_pixel(16, 6), Rgba([255, 0, 0, 255]));
        assert_eq!(*pass.image.get_pixel(16, 1), SILHOUETTE_COLOR);
    }

    #[test]
    fn material_colors_preserve_straight_alpha() {
        for (mode, alpha, cutoff, expected_alpha) in [
            ("BLEND", 0.5, 0.5, 128),
            ("BLEND", 0.0, 0.5, 0),
            ("BLEND", 1.0, 0.5, 255),
            ("OPAQUE", 0.5, 0.5, 255),
            ("MASK", 0.4, 0.5, 0),
            ("MASK", 0.5, 0.5, 255),
            ("MASK", 0.5, 0.6, 0),
        ] {
            let json = format!(
                r#"{{"asset":{{"version":"2.0"}},"materials":[{{"alphaMode":"{mode}","alphaCutoff":{cutoff},"pbrMetallicRoughness":{{"baseColorFactor":[1.0,0.5,0.0,{alpha}]}}}}]}}"#
            );
            let gltf = gltf::Gltf::from_slice(json.as_bytes()).unwrap();
            let color = material_color(gltf.materials().next().unwrap());
            assert_eq!(color, Rgba([255, 188, 0, expected_alpha]), "{json}");
        }
    }

    #[test]
    fn rejects_invalid_glb_bytes() {
        render(&[] as &[u8; 0], ImageOptions::default()).unwrap_err();
        render(b"not a GLB".as_slice(), ImageOptions::default()).unwrap_err();
    }

    #[test]
    fn ignores_anchors_outside_kittycad_metadata() {
        let extras = serde_json::json!({"anchors": null, "vendor": {"anchor": {}}});
        assert!(KittyCadExtras::from_extras(&extras).is_none());
    }

    #[test]
    fn visits_arbitrary_extras_without_descending_into_their_payloads() {
        let json = serde_json::json!({
            "extras": {"vendor": {"extras": "opaque"}},
            "extensions": {"a/b~": [{"extras": [1, 2]}, {"extras": "label"}]}
        });
        let mut paths = Vec::new();
        visit_extras(&json, "", &mut |path, extras| {
            assert_eq!(json.pointer(path), Some(extras));
            paths.push(path.to_owned());
            Ok(())
        })
        .unwrap();
        paths.sort();
        assert_eq!(
            paths,
            ["/extensions/a~1b~0/0/extras", "/extensions/a~1b~0/1/extras", "/extras"]
        );
    }

    #[test]
    fn collects_anchors_only_from_the_selected_scene() {
        let bytes = triangle_glb(&square_triangles(), 1.0, r#"{"mesh":0}"#);
        let mut glb = gltf::binary::Glb::from_slice(&bytes).unwrap();
        let mut json: Value = serde_json::from_slice(&glb.json).unwrap();
        let extras = |x: i32| {
            serde_json::json!({"KITTYCAD": {"anchor": {
                "id": uuid::Uuid::nil(), "location": [x, 0, 0], "orientation": [0, 0, 0, 1]
            }}})
        };
        json["scene"] = 1.into();
        json["scenes"] = serde_json::json!([
            {"nodes": [0], "extras": extras(1)},
            {"nodes": [1], "extras": extras(2)}
        ]);
        json["nodes"] = serde_json::json!([
            {"mesh": 0, "extras": extras(3), "extensions": {"KITTYCAD_boundary_representation": {"solid": 0}}},
            {"children": [2, 3]},
            {"mesh": 1, "extras": extras(4), "extensions": {"KITTYCAD_boundary_representation": {"solid": 1}}},
            {"mesh": 1}
        ]);
        json["meshes"] = serde_json::json!([json["meshes"][0], json["meshes"][0]]);
        json["meshes"][0]["primitives"][0]["extras"] = extras(5);
        json["meshes"][1]["primitives"][0]["extras"] = extras(6);
        json["extensionsUsed"] = serde_json::json!(["KITTYCAD_boundary_representation"]);
        json["extensions"] = serde_json::json!({"KITTYCAD_boundary_representation": {
            "vertices": [], "edges": [], "curves3D": [],
            "solids": [{"shells": [], "extras": extras(7)}, {"shells": [], "extras": extras(8)}]
        }});
        let mut locations = |json: &Value| {
            glb.json = serde_json::to_vec(json).unwrap().into();
            let model = LoadedGlb::parse(&glb.to_vec().unwrap(), io::sink()).unwrap();
            let mut xs: Vec<_> = model.anchors.iter().map(|a| a.world_location().x).collect();
            xs.sort_by(f64::total_cmp);
            xs
        };
        assert_eq!(locations(&json), [2000., 4000., 6000., 8000.]);
        json.as_object_mut().unwrap().remove("scene");
        assert_eq!(locations(&json), [1000., 3000., 5000., 7000.]);
    }

    #[test]
    fn renders_glb_with_typed_brep_and_anchor_extras() {
        let bytes = triangle_glb(&square_triangles(), 1.0, r#"{"mesh":0}"#);
        let mut extras_output = Vec::new();
        assert!(
            LoadedGlb::parse(&bytes, &mut extras_output)
                .err()
                .unwrap()
                .contains("KITTYCAD_boundary_representation")
        );
        assert!(extras_output.is_empty());
        let mut glb = gltf::binary::Glb::from_slice(&bytes).unwrap();
        let mut json: serde_json::Value = serde_json::from_slice(&glb.json).unwrap();
        json["nodes"][0]["extensions"] = serde_json::json!({"KITTYCAD_boundary_representation": {"solid": 0}});
        json["extras"] = serde_json::json!({"source": "test"});
        json["meshes"][0]["primitives"][0]["extras"] = serde_json::json!({"KITTYCAD": {"faceIndex": 0}});
        json["extensionsRequired"] = serde_json::json!(["KITTYCAD_boundary_representation"]);
        json["extensionsUsed"] = serde_json::json!(["KITTYCAD_boundary_representation"]);
        json["extensions"] = serde_json::json!({"KITTYCAD_boundary_representation": {
            "vertices": [[-0.01, -0.01, 0], [0.01, -0.01, 0]],
            "edges": [{"curve": [0, 1], "start": 0, "end": 1, "t": [0, 0.02]}],
            "curves3D": [{"type": "line", "line": {"origin": [-0.01, -0.01, 0], "direction": [1, 0, 0]}}],
            "solids": [{"shells": [], "extras": {"KITTYCAD": {
                "material": 0,
                "anchors": [{"id": uuid::Uuid::nil(), "location": [0.0010000000001, 0.0, 0.0], "orientation": [0.0, 0.0, 0.0, 1e-200]}]
            }}}]
        }});
        glb.json = serde_json::to_vec(&json).unwrap().into();
        let bytes = glb.to_vec().unwrap();
        let model = LoadedGlb::parse(&bytes, &mut extras_output).unwrap();
        assert_eq!(model.anchors.len(), 1);
        assert!((model.anchors[0].world_location().x - 1.0000000001).abs() < 1e-14);
        let extras_output = String::from_utf8(extras_output).unwrap();
        assert_eq!(extras_output.lines().count(), 3);
        assert!(extras_output.contains(r#"GLB extras at /extras = {"source":"test"}"#));
        assert!(extras_output.contains(r#"/meshes/0/primitives/0/extras = {"KITTYCAD":{"faceIndex":0}}"#));
        assert!(extras_output.contains("/KITTYCAD_boundary_representation/solids/0/extras = "));
        assert!(extras_output.contains(r#""material":0"#));
        let image = render(&bytes, ImageOptions::default()).unwrap().into_rgba8();
        assert!(image.pixels().any(|pixel| *pixel == EDGE_COLOR));
        assert!(image.pixels().any(|pixel| *pixel == SILHOUETTE_COLOR));
        for color in [Rgba([255, 0, 0, 255]), Rgba([0, 255, 0, 255]), Rgba([0, 0, 255, 255])] {
            assert!(image.pixels().any(|pixel| *pixel == color));
        }
        assert!(LoadedGlb::parse(&bytes[..bytes.len() - 8], io::sink()).is_err());
    }

    #[test]
    fn parses_glb_argument() {
        let options = parse_args(vec!["model.glb".into()]).unwrap().unwrap();
        assert_eq!(options.glb, PathBuf::from("model.glb"));
        assert!(matches!(options.image_options, ImageOptions::Sm1k));
    }

    #[test]
    fn parses_image_presets() {
        for (preset, maximum) in [("sm1k", 1024), ("Md2k", 2048), ("lg4k", 4096)] {
            let options = parse_args(vec!["model.glb".into(), preset.into()]).unwrap().unwrap();
            let size = options.image_options.size();
            assert_eq!((size.x, size.y), (maximum, maximum));
        }
    }

    #[test]
    fn rejects_invalid_image_presets() {
        for invalid in ["", "unknown", "1280"] {
            parse_args(vec!["model.glb".into(), invalid.into()]).unwrap_err();
        }
    }

    #[test]
    fn rejects_extra_arguments() {
        parse_args(vec!["one.glb".into(), "two.glb".into()]).unwrap_err();
        parse_args(vec!["model.kcl".into()]).unwrap_err();
        parse_args(vec![]).unwrap_err();
        parse_args(vec!["model.glb".into(), "1280".into(), "720".into()]).unwrap_err();
        parse_args(vec!["model.glb".into(), "sm1k".into(), "extra".into()]).unwrap_err();
    }

    #[test]
    fn rasterizes_a_line() {
        let data = BrepRenderData {
            edge_polylines: vec![vec![Vec3::new(-1.0, 0.0, 0.0), Vec3::new(1.0, 0.0, 0.0)]],
        };
        let view = ViewProjection::from_points(data.edge_polylines.iter().flatten().copied(), 32, 32).unwrap();
        let image = render_edges(&data, &view.fit_anchors(&[]));
        assert!(image.pixels().any(|pixel| *pixel != BACKGROUND));
        assert!(image.pixels().all(|pixel| *pixel == BACKGROUND || *pixel == EDGE_COLOR));
    }

    #[test]
    fn depth_tests_flat_faces() {
        let mut image = RgbaImage::from_pixel(8, 8, BACKGROUND);
        let mut depth = vec![f32::INFINITY; 64];
        let triangle = |depth| {
            ScreenTriangle::from([
                ScreenPoint { x: 1.0, y: 1.0, depth },
                ScreenPoint { x: 1.0, y: 7.0, depth },
                ScreenPoint { x: 7.0, y: 1.0, depth },
            ])
        };
        draw_triangle(&mut image, &mut depth, &triangle(0.0), Rgba([255, 0, 0, 0]));
        assert!(image.pixels().all(|pixel| *pixel == BACKGROUND));
        assert!(depth.iter().all(|value| *value == f32::INFINITY));
        let near = Rgba([1, 2, 3, 128]);
        draw_triangle(&mut image, &mut depth, &triangle(1.0), near);
        draw_triangle(&mut image, &mut depth, &triangle(2.0), Rgba([4, 5, 6, 255]));
        assert_eq!(*image.get_pixel(2, 2), near);
    }

    #[test]
    fn backfaces_use_opaque_cyan() {
        let data = BrepRenderData {
            edge_polylines: vec![vec![-Vec3::repeat(1.0), Vec3::repeat(1.0)]],
        };
        let view = ViewProjection::from_points(data.edge_polylines.iter().flatten().copied(), 32, 32).unwrap();
        // This counterclockwise triangle has a normal pointing toward the camera.
        let front = [
            view.project(-view.right - view.up),
            view.project(view.right - view.up),
            view.project(view.up),
        ];
        for alpha in [128, 255] {
            let material = Rgba([255, 100, 0, alpha]);
            for (points, expected) in [
                (front, material),
                ([front[0], front[2], front[1]], Rgba([0, 213, 255, 255])),
            ] {
                let mut image = RgbaImage::from_pixel(32, 32, BACKGROUND);
                let mut depth = vec![f32::INFINITY; 32 * 32];
                draw_triangle(&mut image, &mut depth, &ScreenTriangle::from(points), material);
                assert_eq!(*image.get_pixel(16, 16), expected);
                assert!(depth[16 * 32 + 16].is_finite());
                assert_eq!(*image.get_pixel(0, 0), BACKGROUND);
            }
        }
    }

    #[test]
    fn hides_edges_behind_the_face_depth_buffer() {
        let mut image = RgbaImage::from_pixel(8, 8, BACKGROUND);
        let depth = vec![0.0; 64];
        let point = |x, depth| ScreenPoint { x, y: 4.0, depth };

        draw_depth_tested_line(
            &mut image,
            &depth,
            point(1.0, 1.0),
            point(7.0, 1.0),
            0.0,
            LINE_WIDTH,
            EDGE_COLOR,
        );
        assert!(image.pixels().all(|pixel| *pixel == BACKGROUND));

        draw_depth_tested_line(
            &mut image,
            &depth,
            point(1.0, -1.0),
            point(7.0, -1.0),
            0.0,
            LINE_WIDTH,
            EDGE_COLOR,
        );
        assert!(image.pixels().any(|pixel| *pixel != BACKGROUND));
    }
}
