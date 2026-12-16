#include <opennurbs.h>
#include <emscripten/bind.h>
#include <nlohmann/json.hpp>
#include <algorithm>
#include <charconv>
#include <cmath>
#include <stdexcept>
#include <unordered_map>
#include <vector>

namespace {
using Json = nlohmann::json;

void require(bool condition, const char* message) {
    if (!condition) throw std::runtime_error(message);
}

constexpr size_t maxPreviewBytes = 32 * 1024 * 1024;

struct DecodeLimit : std::runtime_error {
    DecodeLimit() : std::runtime_error("3DM preview exceeds decoded geometry limit") {}
};

struct DecodeBudget {
    size_t records = 100'000;
    size_t values = 2'000'000;

    static void spend(size_t& remaining, size_t count) {
        if (count > remaining) throw DecodeLimit();
        remaining -= count;
    }

    void record() { spend(records, 1); }
    void coordinates(size_t count) { spend(values, count); }
};

// Serialize directly into the snapshot to avoid allocating a JSON node per coordinate.
struct Array {
    std::string data = "[";
    void add(const std::string& value) {
        if (data.size() > 1) data += ',';
        data += value;
    }
    std::string finish() { data += ']'; return std::move(data); }
};

std::string number(double value) {
    require(std::isfinite(value), "Invalid spline coordinate");
    char buffer[32];
    auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
    require(result.ec == std::errc{}, "Cannot encode coordinate");
    return {buffer, result.ptr};
}

template<typename T> std::string pair(T a, T b) {
    return "[" + std::to_string(a) + "," + std::to_string(b) + "]";
}

// OpenNURBS omits the two superfluous end knots used by the evaluator.
void appendKnots(Array& result, const double* values, int count) {
    require(values && count > 0, "Missing spline knots");
    result.add(number(values[0]));
    for (int i = 0; i < count; ++i) result.add(number(values[i]));
    result.add(number(values[count - 1]));
}

std::string surfaceData(const ON_NurbsSurface& s, double scale, DecodeBudget& budget) {
    const auto uCount = s.CVCount(0), vCount = s.CVCount(1);
    require(uCount > 0 && vCount > 0, "Invalid surface control point counts");
    const size_t coordinatesPerPoint = s.IsRational() ? 4 : 3;
    if (size_t(uCount) > budget.values / coordinatesPerPoint / size_t(vCount)) throw DecodeLimit();
    budget.coordinates(size_t(uCount) * size_t(vCount) * coordinatesPerPoint);
    for (int axis = 0; axis < 2; ++axis) {
        const int knotCount = s.KnotCount(axis);
        require(knotCount > 0, "Missing surface knots");
        budget.coordinates(size_t(knotCount) + 2);
    }
    Array points, weights, knots;
    for (int u = 0; u < s.CVCount(0); ++u) {
        for (int v = 0; v < s.CVCount(1); ++v) {
            ON_3dPoint p;
            require(s.GetCV(u, v, p), "Invalid surface control point");
            points.add("[" + number(p.x * scale) + "," + number(p.y * scale) + "," + number(p.z * scale) + "]");
            if (s.IsRational()) weights.add(number(s.Weight(u, v)));
        }
    }
    for (int axis = 0; axis < 2; ++axis) appendKnots(knots, s.m_knot[axis], s.KnotCount(axis));
    return R"({"type":"nurbs","nurbs":{"controlPoints":)" + points.finish() +
        R"(,"weights":)" + weights.finish() + R"(,"knotVector":)" + knots.finish() +
        R"(,"order":)" + pair(s.Order(0), s.Order(1)) +
        R"(,"numControlPoints":)" + pair(s.CVCount(0), s.CVCount(1)) +
        R"(,"numKnots":)" + pair(s.KnotCount(0) + 2, s.KnotCount(1) + 2) +
        R"(,"closed":)" + Json::array({s.IsClosed(0), s.IsClosed(1)}).dump() + "}}";
}

// Map the original span boundaries into the converted surface's UVs. Send
// the samples directly instead of fitting and re-evaluating a linear spline.
std::string sampleTrim(const ON_BrepTrim& trim, const ON_Surface& surface, int form, DecodeBudget& budget) {
    constexpr int maxSegments = 16383; // Rust's trim sampling budget includes both endpoints.
    const int spans = trim.SpanCount();
    require(spans > 0 && spans <= maxSegments, "Unsupported trim span count");
    const int steps = std::min(16, maxSegments / spans);
    budget.coordinates(2 * (spans * steps + 1));
    std::vector<double> boundaries(spans + 1);
    require(trim.GetSpanVector(boundaries.data()), "Invalid trim spans");
    Array points;
    for (int span = 0; span < spans; ++span) {
        ON_Interval interval(boundaries[span], boundaries[span + 1]);
        for (int i = span == 0 ? 0 : 1; i <= steps; ++i) {
            auto p = trim.PointAt(interval.ParameterAt(double(i) / steps));
            if (form != 1) {
                double u, v;
                require(surface.GetNurbFormParameterFromSurfaceParameter(p.x, p.y, &u, &v),
                        "Cannot map trim onto converted surface");
                p.Set(u, v, 0);
            }
            points.add("[" + number(p.x) + "," + number(p.y) + "]");
        }
    }
    return R"({"type":"polyline","points":)" + points.finish() + "}";
}

// A bilinear patch is affine only when opposite edges have the same vector.
bool affinePatch(const ON_NurbsSurface& s) {
    if (s.IsRational() || s.CVCount(0) != 2 || s.CVCount(1) != 2) return false;
    ON_3dPoint a, b, c, d;
    return s.GetCV(0, 0, a) && s.GetCV(1, 0, b) && s.GetCV(0, 1, c) && s.GetCV(1, 1, d)
        && ((b - a) - (d - c)).Length() <= ON_ZERO_TOLERANCE;
}

std::string bodyData(const ON_Brep& brep, double scale, DecodeBudget& budget) {
    struct EncodedSurface { size_t index; int form; };
    std::unordered_map<int, EncodedSurface> encodedSurfaces;
    Array surfaces, curves;
    size_t curveIndex = 0;
    Json faces = Json::array(), loops = Json::array();
    for (int i = 0; i < brep.m_F.Count(); ++i) {
        budget.record();
        const auto& face = brep.m_F[i];
        const auto* source = face.SurfaceOf();
        require(source, "Missing face surface");
        const int surfaceIndex = face.SurfaceIndexOf();
        auto encoded = encodedSurfaces.find(surfaceIndex);
        if (encoded == encodedSurfaces.end()) {
            ON_NurbsSurface surface;
            const bool plane = ON_PlaneSurface::Cast(source) != nullptr;
            const int form = plane ? 1 : source->GetNurbForm(surface);
            require(form != 0, "Invalid face surface");
            if (plane || (form == 1 && affinePatch(surface))) {
                // A plane trim can extend beyond the finite NURBS patch.
                ON_3dPoint origin;
                ON_3dVector u, v;
                const double s = source->Domain(0).Min(), t = source->Domain(1).Min();
                require(source->Ev1Der(s, t, origin, u, v), "Invalid plane basis");
                origin = origin - s * u - t * v;
                auto xyz = [scale](const auto& p) {
                    return Json::array({p.x * scale, p.y * scale, p.z * scale});
                };
                Json basis = {{"origin", xyz(origin)}, {"xAxis", xyz(u)}, {"yAxis", xyz(v)}};
                surfaces.add(Json{{"type", "plane"}, {"plane", basis}}.dump());
            } else {
                surfaces.add(surfaceData(surface, scale, budget));
            }
            encoded = encodedSurfaces.emplace(surfaceIndex, EncodedSurface{encodedSurfaces.size(), form}).first;
        }
        const int form = encoded->second.form;
        Json refs = Json::array();
        const auto* outer = face.OuterLoop();
        require(outer, "Missing outer boundary");
        auto appendLoop = [&](const ON_BrepLoop& loop) {
            budget.record();
            Json traces = Json::array();
            for (int t = 0; t < loop.TrimCount(); ++t) {
                budget.record();
                const auto* trim = loop.Trim(t);
                require(trim, "Missing trim");
                ON_NurbsCurve c;
                if (form == 1) require(trim->GetNurbForm(c) != 0, "Invalid trim spline");
                if (form != 1 || c.CVCount() > 4096) {
                    curves.add(sampleTrim(*trim, *source, form, budget));
                    traces.push_back({{"curve", {curveIndex++, 1}}, {"t", {trim->Domain().Min(), trim->Domain().Max()}}});
                    continue;
                }
                require(c.CVCount() > 0 && c.KnotCount() > 0, "Invalid trim spline counts");
                budget.coordinates(size_t(c.CVCount()) * (c.IsRational() ? 3 : 2) + size_t(c.KnotCount()) + 2);
                Array points, weights, knots;
                for (int k = 0; k < c.CVCount(); ++k) {
                    ON_3dPoint p;
                    require(c.GetCV(k, p), "Invalid trim control point");
                    points.add("[" + number(p.x) + "," + number(p.y) + "]");
                    if (c.IsRational()) weights.add(number(c.Weight(k)));
                }
                traces.push_back({{"curve", {curveIndex++, 1}}, {"t", {c.Domain().Min(), c.Domain().Max()}}});
                appendKnots(knots, c.m_knot, c.KnotCount());
                curves.add(R"({"type":"nurbs","nurbs":{"controlPoints":)" + points.finish() +
                    R"(,"weights":)" + weights.finish() + R"(,"order":)" + std::to_string(c.Order()) +
                    R"(,"knotVector":)" + knots.finish() + "}}");
            }
            refs.push_back({loops.size(), 1});
            loops.push_back({{"traces", traces}});
        };
        appendLoop(*outer);
        for (int l = 0; l < face.LoopCount(); ++l) {
            const auto* loop = face.Loop(l);
            require(loop, "Missing face boundary");
            if (loop != outer) appendLoop(*loop);
        }
        faces.push_back({{"surface", {encoded->second.index, face.m_bRev ? -1 : 1}}, {"loops", refs}});
    }
    return R"({"faces":)" + faces.dump() + R"(,"surfaces":)" + surfaces.finish() +
        R"(,"loops":)" + loops.dump() + R"(,"curves2D":)" + curves.finish() + "}";
}

std::string readPreview(emscripten::val bytes) {
    const size_t byteLength = bytes["byteLength"].as<size_t>();
    require(byteLength <= maxPreviewBytes, "3DM archive exceeds preview size limit");
    std::vector<unsigned char> buffer(byteLength);
    emscripten::val(emscripten::typed_memory_view(buffer.size(), buffer.data())).call<void>("set", bytes);
    ON_Read3dmBufferArchive archive(buffer.size(), buffer.data(), false, 0, 0);
    ONX_Model model;
    require(model.Read(archive), "Invalid 3DM archive");
    const auto scale = ON::UnitScale(model.m_settings.m_ModelUnitsAndTolerances.m_unit_system,
                                     ON_UnitSystem(ON::LengthUnitSystem::Meters));
    Array bodies;
    DecodeBudget budget;
    Json errors = Json::array();
    ONX_ModelComponentIterator objects(model, ON_ModelComponent::Type::ModelGeometry);
    for (auto ref = objects.FirstComponentReference(); !ref.IsEmpty(); ref = objects.NextComponentReference()) {
        const auto* object = ON_ModelGeometryComponent::Cast(ref.ModelComponent());
        const auto* brep = object ? ON_Brep::Cast(object->Geometry(nullptr)) : nullptr;
        if (!brep) continue;
        char uuid[37];
        ON_UuidToString(object->Id(), uuid);
        try {
            budget.record();
            auto body = R"({"id":)" + Json(uuid).dump() + R"(,"brep":)" + bodyData(*brep, scale, budget) + "}";
            if (body.size() >= maxPreviewBytes - bodies.data.size()) throw DecodeLimit();
            bodies.add(body);
        } catch (const DecodeLimit& e) {
            errors.push_back(e.what());
            break;
        } catch (const std::exception& e) {
            errors.push_back(std::string(uuid) + ": " + e.what());
        }
    }
    return R"({"version":1,"coordinateSystem":"z-up","bodies":)" + bodies.finish() + R"(,"errors":)" + errors.dump() + "}";
}
}

EMSCRIPTEN_BINDINGS(preview_reader) {
    ON::Begin();
    emscripten::function("readPreview", +[](emscripten::val bytes) {
        try {
            return emscripten::val(readPreview(bytes));
        } catch (const std::exception& e) {
            return emscripten::val::global("Error").new_(std::string(e.what()));
        }
    });
}
