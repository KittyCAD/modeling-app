export const sharedCircles = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)

sketch001 = sketch(on = XY) {
  circle1 = circle(start = [var 3.6mm, var 1.64mm], center = [var 0mm, var 0mm])
  coincident([circle1.center, ORIGIN])
  circle2 = circle(start = [var 3.6mm, var 1.64mm], center = [var 3.95mm, var 0mm])
  horizontal([circle2.center, ORIGIN])
  coincident([circle2.center, circle1])
  coincident([circle2.start, circle1.start])
}`

export const splitCircles =
  sharedCircles.slice(0, -1) +
  `  line(start = [var -4mm, var -4.38mm], end = [var -0.79mm, var 5.58mm])
}`
