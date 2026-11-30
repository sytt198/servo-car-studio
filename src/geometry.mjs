/** Maps the wheel tread radially about its axle. Vertices inside the model's protected hub radius are copied unchanged. */
export function resizeTread(positions, target, {center, axis, protectedRadius, radius}, deltaDiameter) {
  const [cx, cy, cz] = center.map(value => value / 1000);
  const [ax, ay, az] = axis;
  const protect = protectedRadius / 1000;
  const blendWidth = (radius - protectedRadius) / 1000;
  const distance = deltaDiameter / 2000;
  if (!distance || blendWidth <= 0) { target.set(positions); return; }
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i] - cx;
    const y = positions[i + 1] - cy;
    const z = positions[i + 2] - cz;
    const axial = ax * x + ay * y + az * z;
    const rx = x - ax * axial;
    const ry = y - ay * axial;
    const rz = z - az * axial;
    const r = Math.hypot(rx, ry, rz);
    const weight = r > protect ? Math.min(1, (r - protect) / blendWidth) : 0;
    const scale = weight ? distance * weight / r : 0;
    target[i] = positions[i] + rx * scale;
    target[i + 1] = positions[i + 1] + ry * scale;
    target[i + 2] = positions[i + 2] + rz * scale;
  }
}
