export interface DragonWaypoint3D {
  x: number;
  y: number;
  z: number; // < 0 renders behind MALISHAEDU typography, >= 0 renders in front
}

export interface SplineSample {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  s: number; // normalized arc length [0..1]
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

export function buildDragonSplineSamples(
  waypoints: DragonWaypoint3D[],
  totalSteps = 220
): SplineSample[] {
  if (waypoints.length < 2) return [];
  const pts: Array<{ x: number; y: number; z: number }> = [];
  const n = waypoints.length;

  for (let i = 0; i <= totalSteps; i += 1) {
    const u = (i / totalSteps) * (n - 1);
    const seg = Math.min(n - 2, Math.floor(u));
    const localT = u - seg;

    const w0 = waypoints[Math.max(0, seg - 1)];
    const w1 = waypoints[seg];
    const w2 = waypoints[Math.min(n - 1, seg + 1)];
    const w3 = waypoints[Math.min(n - 1, seg + 2)];

    pts.push({
      x: catmullRom(w0.x, w1.x, w2.x, w3.x, localT),
      y: catmullRom(w0.y, w1.y, w2.y, w3.y, localT),
      z: catmullRom(w0.z, w1.z, w2.z, w3.z, localT),
    });
  }

  // Compute cumulative arc length so dragon travels at uniform world speed
  const cumLen = new Float32Array(pts.length);
  for (let i = 1; i < pts.length; i += 1) {
    const dx = pts[i].x - pts[i - 1].x;
    const dy = pts[i].y - pts[i - 1].y;
    cumLen[i] = cumLen[i - 1] + Math.hypot(dx, dy);
  }
  const totalLen = Math.max(1, cumLen[pts.length - 1]);

  // Resample evenly by arc length
  const samples: SplineSample[] = [];
  let cursor = 0;
  for (let i = 0; i <= totalSteps; i += 1) {
    const targetLen = (i / totalSteps) * totalLen;
    while (cursor < pts.length - 2 && cumLen[cursor + 1] < targetLen) {
      cursor += 1;
    }
    const span = Math.max(1e-5, cumLen[cursor + 1] - cumLen[cursor]);
    const frac = Math.max(0, Math.min(1, (targetLen - cumLen[cursor]) / span));
    const pA = pts[cursor];
    const pB = pts[cursor + 1];
    samples.push({
      x: pA.x + (pB.x - pA.x) * frac,
      y: pA.y + (pB.y - pA.y) * frac,
      z: pA.z + (pB.z - pA.z) * frac,
      tx: 1,
      ty: 0,
      nx: 0,
      ny: 1,
      s: i / totalSteps,
    });
  }

  for (let i = 0; i < samples.length; i += 1) {
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(samples.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.max(1e-4, Math.hypot(dx, dy));
    samples[i].tx = dx / len;
    samples[i].ty = dy / len;
    samples[i].nx = -samples[i].ty;
    samples[i].ny = samples[i].tx;
  }

  return samples;
}

export function sampleSplineAtS(samples: SplineSample[], s: number): SplineSample {
  if (samples.length === 0) {
    return { x: 0, y: 0, z: 0, tx: 1, ty: 0, nx: 0, ny: 1, s: 0 };
  }
  const clamped = Math.max(0, Math.min(1, s));
  const f = clamped * (samples.length - 1);
  const idx = Math.min(samples.length - 2, Math.floor(f));
  const frac = f - idx;
  const a = samples[idx];
  const b = samples[idx + 1];
  const tx = a.tx + (b.tx - a.tx) * frac;
  const ty = a.ty + (b.ty - a.ty) * frac;
  const tLen = Math.max(1e-4, Math.hypot(tx, ty));
  const ux = tx / tLen;
  const uy = ty / tLen;
  return {
    x: a.x + (b.x - a.x) * frac,
    y: a.y + (b.y - a.y) * frac,
    z: a.z + (b.z - a.z) * frac,
    tx: ux,
    ty: uy,
    nx: -uy,
    ny: ux,
    s: clamped,
  };
}

function drawDragonClawLimb(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  tx: number,
  ty: number,
  nx: number,
  ny: number,
  sideSign: number,
  scale: number
) {
  ctx.save();
  ctx.translate(x, y);
  const baseAngle = Math.atan2(ty, tx);
  ctx.rotate(baseAngle);

  const dirY = sideSign;
  // Upper dark armored dragon leg
  ctx.beginPath();
  ctx.moveTo(-2 * scale, dirY * 2 * scale);
  ctx.quadraticCurveTo(
    4 * scale,
    dirY * 9 * scale,
    9 * scale,
    dirY * 12.5 * scale
  );
  ctx.lineWidth = 4.2 * scale;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#081B36';
  ctx.stroke();

  ctx.lineWidth = 1.15 * scale;
  ctx.strokeStyle = '#22D3EE';
  ctx.stroke();

  // Sharp neon pink-magenta talons fanning from paw
  const px = 9 * scale;
  const py = dirY * 12.5 * scale;
  const talonAngles = [-0.55, 0.0, 0.55];
  for (let i = 0; i < talonAngles.length; i += 1) {
    const a = dirY * (Math.PI * 0.42) + talonAngles[i];
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px + Math.cos(a) * 5.2 * scale, py + Math.sin(a) * 5.2 * scale);
    ctx.strokeStyle = '#F472B6';
    ctx.lineWidth = 1.45 * scale;
    ctx.stroke();
  }

  void nx;
  void ny;
  ctx.restore();
}

function drawChineseNeonDragonHead(
  ctx: CanvasRenderingContext2D,
  pt: SplineSample,
  scale: number,
  elapsedSec: number,
  portalFade: number,
  jawOpen = 0.28,
  extraYawRad = 0
) {
  ctx.save();
  ctx.translate(pt.x, pt.y);
  const angle = Math.atan2(pt.ty, pt.tx) + extraYawRad;
  // Flip vertically if facing left so dragon stays naturally upright rather than upside-down
  const flipY = Math.cos(angle) < -0.15 ? -1 : 1;
  ctx.rotate(angle);
  ctx.scale(1, flipY);
  ctx.globalAlpha = Math.max(0, Math.min(1, portalFade));

  const s = scale;
  const jawAngle = 0.08 + Math.max(0, Math.min(1, jawOpen)) * 0.56;

  // 1. Dark mystical flame-mane halo behind head
  ctx.save();
  ctx.shadowColor = '#EC4899';
  ctx.shadowBlur = 10 * s;
  ctx.beginPath();
  ctx.moveTo(-10 * s, -8 * s);
  ctx.quadraticCurveTo(-18 * s, -15 * s, -24 * s, -10 * s);
  ctx.quadraticCurveTo(-17 * s, -3 * s, -22 * s, 4 * s);
  ctx.quadraticCurveTo(-15 * s, 9 * s, -10 * s, 7 * s);
  ctx.closePath();
  ctx.fillStyle = 'rgba(236, 72, 153, 0.28)';
  ctx.fill();
  ctx.restore();

  // 2. Branching cyan-and-magenta antlers sweeping backward
  ctx.save();
  ctx.shadowColor = '#22D3EE';
  ctx.shadowBlur = 7 * s;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Upper antler
  ctx.beginPath();
  ctx.moveTo(-2 * s, -6 * s);
  ctx.quadraticCurveTo(-11 * s, -17 * s, -22 * s, -19 * s);
  ctx.moveTo(-11 * s, -13 * s);
  ctx.lineTo(-14 * s, -21 * s);
  ctx.strokeStyle = '#22D3EE';
  ctx.lineWidth = 2.1 * s;
  ctx.stroke();

  // Secondary violet-pink horn plume
  ctx.beginPath();
  ctx.moveTo(-5 * s, -4.5 * s);
  ctx.quadraticCurveTo(-15 * s, -11 * s, -23 * s, -9 * s);
  ctx.strokeStyle = '#E879F9';
  ctx.lineWidth = 1.65 * s;
  ctx.stroke();
  ctx.restore();

  // 3. Lower jaw (pivots open dynamically for roaring "haaa" fire breath)
  ctx.save();
  ctx.translate(-3 * s, 1.5 * s);
  ctx.rotate(jawAngle);
  ctx.shadowColor = '#00F0FF';
  ctx.shadowBlur = 7 * s;
  ctx.beginPath();
  ctx.moveTo(-2 * s, 0.5 * s);
  ctx.lineTo(13.5 * s, 3.6 * s);
  ctx.lineTo(16.0 * s, 1.2 * s);
  ctx.lineTo(7 * s, -0.4 * s);
  ctx.closePath();
  ctx.fillStyle = '#07152B';
  ctx.fill();
  ctx.strokeStyle = '#38BDF8';
  ctx.lineWidth = 1.2 * s;
  ctx.stroke();

  // Lower sharp white fangs
  ctx.fillStyle = '#F8FAFC';
  for (let t = 0; t < 2; t += 1) {
    const txPos = (7.5 + t * 4.2) * s;
    ctx.beginPath();
    ctx.moveTo(txPos - 0.8 * s, 0.6 * s);
    ctx.lineTo(txPos + 0.8 * s, 0.6 * s);
    ctx.lineTo(txPos, -1.8 * s);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Glowing fiery throat core visible when roaring mouth opens wide
  if (jawOpen > 0.2) {
    ctx.save();
    ctx.globalAlpha *= Math.min(1, (jawOpen - 0.2) * 1.4);
    const throatGrad = ctx.createRadialGradient(4 * s, 2 * s, 0.5 * s, 5 * s, 2 * s, 8 * s);
    throatGrad.addColorStop(0, '#FFFFFF');
    throatGrad.addColorStop(0.45, '#00F5D4');
    throatGrad.addColorStop(1, 'rgba(236, 72, 153, 0)');
    ctx.fillStyle = throatGrad;
    ctx.beginPath();
    ctx.arc(4.5 * s, 2.2 * s, 7.5 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 4. Upper armored dragon skull & curved snout
  ctx.save();
  ctx.shadowColor = '#00F0FF';
  ctx.shadowBlur = 8 * s;

  // Sharp white upper fangs
  ctx.fillStyle = '#F8FAFC';
  for (let t = 0; t < 3; t += 1) {
    const txPos = (3.5 + t * 3.1) * s;
    ctx.beginPath();
    ctx.moveTo(txPos - 0.9 * s, 0.2 * s);
    ctx.lineTo(txPos + 0.9 * s, 0.2 * s);
    ctx.lineTo(txPos, 2.6 * s);
    ctx.closePath();
    ctx.fill();
  }

  ctx.beginPath();
  ctx.moveTo(-9 * s, -5.5 * s);
  ctx.quadraticCurveTo(0 * s, -10.5 * s, 8 * s, -5.5 * s);
  ctx.lineTo(14.5 * s, -3.5 * s);
  ctx.quadraticCurveTo(16.5 * s, -0.5 * s, 13 * s, 1.2 * s);
  ctx.lineTo(1.5 * s, 0.5 * s);
  ctx.quadraticCurveTo(-4 * s, 2.5 * s, -9 * s, 1.5 * s);
  ctx.closePath();
  ctx.fillStyle = '#0A2142';
  ctx.fill();
  ctx.strokeStyle = '#22D3EE';
  ctx.lineWidth = 1.45 * s;
  ctx.stroke();
  ctx.restore();

  // 5. Glowing cyan forehead & nose flame markings (matching image_6ad1458f.png)
  ctx.save();
  ctx.shadowColor = '#00F5D4';
  ctx.shadowBlur = 7 * s;
  ctx.beginPath();
  ctx.moveTo(-3 * s, -6.5 * s);
  ctx.quadraticCurveTo(1 * s, -8.5 * s, 5 * s, -5.5 * s);
  ctx.moveTo(9 * s, -3.8 * s);
  ctx.lineTo(12.8 * s, -2.8 * s);
  ctx.strokeStyle = '#00F5D4';
  ctx.lineWidth = 1.65 * s;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();

  // 6. Fierce glowing crimson-gold eye
  ctx.save();
  ctx.shadowColor = '#EF4444';
  ctx.shadowBlur = 9 * s;
  ctx.beginPath();
  ctx.ellipse(3.2 * s, -3.3 * s, 2.7 * s, 1.4 * s, -0.25, 0, Math.PI * 2);
  ctx.fillStyle = '#EF4444';
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(3.5 * s, -3.3 * s, 1.25 * s, 0.75 * s, -0.25, 0, Math.PI * 2);
  ctx.fillStyle = '#FEF08A';
  ctx.fill();
  ctx.restore();

  // 7. Long flowing cyan-pink dragon whiskers undulating in flight
  const waveA = Math.sin(elapsedSec * 9.5) * 3.5 * s;
  const waveB = Math.cos(elapsedSec * 8.0) * 3.5 * s;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.shadowColor = '#F472B6';
  ctx.shadowBlur = 6 * s;

  ctx.beginPath();
  ctx.moveTo(12 * s, -1.8 * s);
  ctx.bezierCurveTo(6 * s, -12 * s + waveA, -6 * s, -11 * s - waveA, -16 * s, -14 * s + waveB);
  ctx.strokeStyle = '#F472B6';
  ctx.lineWidth = 1.25 * s;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(12 * s, 0.2 * s);
  ctx.bezierCurveTo(5 * s, 10 * s - waveB, -7 * s, 11 * s + waveA, -18 * s, 12 * s - waveA);
  ctx.strokeStyle = '#38BDF8';
  ctx.lineWidth = 1.2 * s;
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

export function drawChineseDragonLayer(
  ctx: CanvasRenderingContext2D,
  samples: SplineSample[],
  headS: number,
  bodyLengthS: number,
  targetLayer: 'back' | 'front',
  scale: number,
  elapsedSec: number
): void {
  if (samples.length < 4) return;
  const rawTailS = headS - bodyLengthS;
  const visStartS = Math.max(0, rawTailS);
  const visEndS = Math.min(1, headS);
  if (visEndS <= visStartS + 0.004) return;

  const STEP_COUNT = 54;
  const bodyPts: Array<SplineSample & { bodyU: number; radius: number }> = [];

  for (let i = 0; i <= STEP_COUNT; i += 1) {
    const frac = i / STEP_COUNT;
    const s = visStartS + (visEndS - visStartS) * frac;
    const sample = sampleSplineAtS(samples, s);

    // Subtle sinusoidal serpent undulation perpendicular to spine
    const bodyU = (s - rawTailS) / Math.max(1e-4, bodyLengthS); // 0 = tail, 1 = head
    const slitherAmp =
      Math.sin(bodyU * Math.PI) *
      Math.sin(bodyU * 14.0 - elapsedSec * 7.2) *
      4.2 *
      scale;

    // Taper smoothly near both Earth portal emergence (s~0) & 'S' portal entry (s~1)
    const entryEnvelope = Math.min(1, s / 0.045, (1 - s) / 0.045);
    const bodyThickness =
      (2.4 + Math.pow(Math.sin(Math.min(1, bodyU * 0.92) * Math.PI * 0.85), 0.7) * 6.8) *
      scale *
      (0.35 + 0.65 * entryEnvelope);

    bodyPts.push({
      ...sample,
      x: sample.x + sample.nx * slitherAmp,
      y: sample.y + sample.ny * slitherAmp,
      bodyU,
      radius: bodyThickness,
    });
  }

  // Group into contiguous runs belonging to targetLayer ('back' when z < 0, 'front' when z >= 0)
  let runStart = -1;
  const runs: Array<[number, number]> = [];
  for (let i = 0; i < bodyPts.length; i += 1) {
    const matches = targetLayer === 'back' ? bodyPts[i].z < 0 : bodyPts[i].z >= 0;
    if (matches && runStart === -1) {
      runStart = i;
    } else if (!matches && runStart !== -1) {
      runs.push([runStart, i - 1]);
      runStart = -1;
    }
  }
  if (runStart !== -1) {
    runs.push([runStart, bodyPts.length - 1]);
  }

  for (let r = 0; r < runs.length; r += 1) {
    const [aIdx, bIdx] = runs[r];
    if (bIdx - aIdx < 1) continue;

    // Build closed tapered serpentine body polygon
    const leftEdge: Array<{ x: number; y: number }> = [];
    const rightEdge: Array<{ x: number; y: number }> = [];

    for (let i = aIdx; i <= bIdx; i += 1) {
      const p = bodyPts[i];
      leftEdge.push({ x: p.x + p.nx * p.radius, y: p.y + p.ny * p.radius });
      rightEdge.push({ x: p.x - p.nx * p.radius, y: p.y - p.ny * p.radius });
    }

    ctx.save();

    // 1. Dark mystical outer mist & violet-pink energy aura
    ctx.shadowColor = '#00F0FF';
    ctx.shadowBlur = 11 * scale;
    ctx.beginPath();
    ctx.moveTo(leftEdge[0].x, leftEdge[0].y);
    for (let i = 1; i < leftEdge.length; i += 1) {
      ctx.lineTo(leftEdge[i].x, leftEdge[i].y);
    }
    for (let i = rightEdge.length - 1; i >= 0; i -= 1) {
      ctx.lineTo(rightEdge[i].x, rightEdge[i].y);
    }
    ctx.closePath();
    ctx.fillStyle = '#091E3A';
    ctx.fill();

    // 2. Crisp glowing neon cyan + magenta body contour lines
    ctx.strokeStyle = '#22D3EE';
    ctx.lineWidth = 1.35 * scale;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Soft pink-violet underbelly wisps along right side of torso
    ctx.shadowColor = '#F472B6';
    ctx.shadowBlur = 6 * scale;
    ctx.beginPath();
    ctx.moveTo(rightEdge[0].x, rightEdge[0].y);
    for (let i = 1; i < rightEdge.length; i += 1) {
      ctx.lineTo(rightEdge[i].x, rightEdge[i].y);
    }
    ctx.strokeStyle = 'rgba(244, 114, 182, 0.72)';
    ctx.lineWidth = 1.1 * scale;
    ctx.stroke();

    // 3. Curved glowing scales across dragon ribs
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(103, 232, 249, 0.42)';
    ctx.lineWidth = 0.85 * scale;
    for (let i = aIdx + 1; i < bIdx; i += 2) {
      const p = bodyPts[i];
      if (p.radius < 2.2) continue;
      ctx.beginPath();
      ctx.moveTo(p.x - p.nx * p.radius * 0.72, p.y - p.ny * p.radius * 0.72);
      ctx.quadraticCurveTo(
        p.x + p.tx * p.radius * 0.65,
        p.y + p.ty * p.radius * 0.65,
        p.x + p.nx * p.radius * 0.72,
        p.y + p.ny * p.radius * 0.72
      );
      ctx.stroke();
    }

    // 4. Electric-cyan glowing dorsal spine ribbon down center-back
    ctx.shadowColor = '#00F5D4';
    ctx.shadowBlur = 8 * scale;
    ctx.beginPath();
    ctx.moveTo(bodyPts[aIdx].x, bodyPts[aIdx].y);
    for (let i = aIdx + 1; i <= bIdx; i += 1) {
      ctx.lineTo(bodyPts[i].x, bodyPts[i].y);
    }
    ctx.strokeStyle = '#22D3EE';
    ctx.lineWidth = 2.4 * scale;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(bodyPts[aIdx].x, bodyPts[aIdx].y);
    for (let i = aIdx + 1; i <= bIdx; i += 1) {
      ctx.lineTo(bodyPts[i].x, bodyPts[i].y);
    }
    ctx.strokeStyle = '#CCFBF1';
    ctx.lineWidth = 0.95 * scale;
    ctx.stroke();

    // 5. Clawed forelimbs & hindlimbs along visible torso
    for (let i = aIdx + 2; i < bIdx - 2; i += 1) {
      const p = bodyPts[i];
      const prevU = bodyPts[i - 1].bodyU;
      if (prevU < 0.74 && p.bodyU >= 0.74) {
        drawDragonClawLimb(ctx, p.x, p.y, p.tx, p.ty, p.nx, p.ny, 1, scale);
      }
      if (prevU < 0.68 && p.bodyU >= 0.68) {
        drawDragonClawLimb(ctx, p.x, p.y, p.tx, p.ty, p.nx, p.ny, -1, scale);
      }
      if (prevU < 0.28 && p.bodyU >= 0.28) {
        drawDragonClawLimb(ctx, p.x, p.y, p.tx, p.ty, p.nx, p.ny, 1, scale * 0.9);
      }
    }

    ctx.restore();
  }

  // 6. Tail flame wisps if tail is visible & matches this z layer
  const firstPt = bodyPts[0];
  const tailMatches = targetLayer === 'back' ? firstPt.z < 0 : firstPt.z >= 0;
  if (tailMatches && rawTailS > 0.005 && rawTailS < 0.99) {
    ctx.save();
    ctx.shadowColor = '#F472B6';
    ctx.shadowBlur = 7 * scale;
    ctx.beginPath();
    ctx.moveTo(firstPt.x, firstPt.y);
    ctx.quadraticCurveTo(
      firstPt.x - firstPt.tx * 12 * scale + firstPt.nx * 7 * scale,
      firstPt.y - firstPt.ty * 12 * scale + firstPt.ny * 7 * scale,
      firstPt.x - firstPt.tx * 20 * scale,
      firstPt.y - firstPt.ty * 20 * scale
    );
    ctx.strokeStyle = '#FB7185';
    ctx.lineWidth = 1.6 * scale;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }

  // 7. Fierce Chinese Dragon Head right at headS (if inside path and matching layer)
  if (headS > 0.01 && headS < 1.01) {
    const headPt = bodyPts[bodyPts.length - 1];
    const headMatches = targetLayer === 'back' ? headPt.z < 0 : headPt.z >= 0;
    if (headMatches) {
      const portalFade = Math.min(1, headS / 0.04, (1.01 - headS) / 0.055);
      drawChineseNeonDragonHead(ctx, headPt, scale, elapsedSec, portalFade);
    }
  }
}

export function drawDragonPortalVortex(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  maxRadius: number,
  strength: number,
  phase: number
): void {
  if (strength <= 0.02) return;
  const r = maxRadius * (0.45 + 0.55 * strength);

  ctx.save();
  ctx.globalAlpha = Math.min(1, strength);

  const grad = ctx.createRadialGradient(x, y, 0, x, y, r * 1.45);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
  grad.addColorStop(0.28, 'rgba(0, 245, 212, 0.82)');
  grad.addColorStop(0.65, 'rgba(236, 72, 153, 0.42)');
  grad.addColorStop(1, 'rgba(6, 182, 212, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, r * 1.45, 0, Math.PI * 2);
  ctx.fill();

  // Spinning neon portal ring
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(phase * 3.5);
  ctx.shadowColor = '#00F5D4';
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.72, 0, Math.PI * 1.45);
  ctx.strokeStyle = '#00F5D4';
  ctx.lineWidth = 2.0;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, r * 0.52, Math.PI * 0.6, Math.PI * 1.9);
  ctx.strokeStyle = '#F472B6';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

export function drawVolcanicAwakeningDragon(
  ctx: CanvasRenderingContext2D,
  globeCx: number,
  globeCy: number,
  globeR: number,
  stageP: number,
  scale: number,
  elapsedSec: number
): void {
  const p = Math.max(0, Math.min(1, stageP));

  // Sub-phases inside the 2.35s volcanic awakening:
  // 0.00..0.24: Lava/plasma pressure swells at globe center like volcano about to erupt
  // 0.18..0.40: Dragon head & upper neck emerge halfway out of the crater
  // 0.36..0.68: Dragon glances Right (+yaw) then Left (-yaw)
  // 0.64..1.00: Dragon opens jaw wide ("haaa kore") & breathes neon fire cone

  const lavaBuild = Math.min(1, p / 0.24);
  const emergeT = Math.max(0, Math.min(1, (p - 0.18) / 0.22));
  const emergeEase = 1 - Math.pow(1 - emergeT, 3);

  // Glance right then left
  let glanceYaw = 0;
  if (p > 0.36 && p < 0.68) {
    const gt = (p - 0.36) / 0.32;
    // Smooth sine wave: +right first half, -left second half
    glanceYaw = Math.sin(gt * Math.PI * 2) * 0.62;
  }

  // Roar jaw opening & neon fire intensity
  let jawOpen = 0.18;
  let fireStrength = 0;
  if (p > 0.62) {
    const ft = Math.max(0, Math.min(1, (p - 0.62) / 0.38));
    jawOpen = 0.18 + Math.sin(Math.min(1, ft * 1.15) * Math.PI * 0.5) * 0.82;
    // Slight close-in right at handoff to flight or keep roaring smoothly
    fireStrength = ft < 0.18 ? ft / 0.18 : ft > 0.88 ? (1 - ft) / 0.12 : 1;
  }

  // 1. Volcanic magma caldera swell inside globe center
  const craterR = globeR * (0.28 + 0.38 * lavaBuild + 0.08 * Math.sin(elapsedSec * 16));
  ctx.save();
  const magmaGrad = ctx.createRadialGradient(globeCx, globeCy, 0, globeCx, globeCy, craterR * 1.45);
  magmaGrad.addColorStop(0, 'rgba(255, 250, 220, 0.96)');
  magmaGrad.addColorStop(0.26, 'rgba(251, 146, 60, 0.90)');
  magmaGrad.addColorStop(0.55, 'rgba(236, 72, 153, 0.68)');
  magmaGrad.addColorStop(0.82, 'rgba(0, 240, 255, 0.38)');
  magmaGrad.addColorStop(1, 'rgba(0, 240, 255, 0)');
  ctx.globalAlpha = 0.7 + 0.3 * lavaBuild;
  ctx.fillStyle = magmaGrad;
  ctx.beginPath();
  ctx.arc(globeCx, globeCy, craterR * 1.45, 0, Math.PI * 2);
  ctx.fill();

  // Pulsing volcanic magma fissure sparks erupting upward from center
  const sparkCount = 8;
  for (let i = 0; i < sparkCount; i += 1) {
    const angle = -Math.PI * 0.5 + ((i - (sparkCount - 1) / 2) * 0.34) + Math.sin(elapsedSec * 7 + i) * 0.08;
    const dist = globeR * (0.15 + ((elapsedSec * 1.8 + i * 0.23) % 0.75)) * (0.45 + 0.55 * lavaBuild);
    const sx = globeCx + Math.cos(angle) * dist * 0.72;
    const sy = globeCy + Math.sin(angle) * dist;
    ctx.beginPath();
    ctx.arc(sx, sy, (1.4 + (i % 3) * 0.6) * scale, 0, Math.PI * 2);
    ctx.fillStyle = i % 2 === 0 ? '#FDE047' : '#00F5D4';
    ctx.fill();
  }
  ctx.restore();

  if (emergeEase <= 0.01) return;

  // Head position glides from crater center up to peek-hover point matching flight spline start
  const startX = globeCx;
  const startY = globeCy + globeR * 0.04;
  const targetX = globeCx + globeR * 0.06;
  const targetY = globeCy - globeR * 0.48;
  const headX = startX + (targetX - startX) * emergeEase;
  const headY = startY + (targetY - startY) * emergeEase;

  // Base forward tangent aimed slightly right-upward before yawing right/left
  const baseTx = 0.78;
  const baseTy = -0.38;
  const bLen = Math.hypot(baseTx, baseTy);
  const ux = baseTx / bLen;
  const uy = baseTy / bLen;

  // 2. Draw glowing emerging serpentine neck connecting crater magma to head
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(globeCx, globeCy + globeR * 0.08);
  ctx.quadraticCurveTo(
    globeCx - globeR * 0.08,
    (globeCy + headY) * 0.5,
    headX,
    headY
  );
  ctx.lineWidth = 10.5 * scale * emergeEase;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#091E3A';
  ctx.shadowColor = '#00F0FF';
  ctx.shadowBlur = 10 * scale;
  ctx.stroke();

  ctx.lineWidth = 2.6 * scale * emergeEase;
  ctx.strokeStyle = '#22D3EE';
  ctx.stroke();
  ctx.restore();

  // 3. Draw fiery neon breath cone ("dragon er motho haaa kore muk diye nion alor agun")
  if (fireStrength > 0.02) {
    const aimAngle = Math.atan2(uy, ux) + glanceYaw;
    const mouthX = headX + Math.cos(aimAngle) * 14 * scale;
    const mouthY = headY + Math.sin(aimAngle) * 14 * scale;
    const coneLen = globeR * (0.95 + 0.75 * fireStrength);

    ctx.save();
    ctx.translate(mouthX, mouthY);
    ctx.rotate(aimAngle);
    ctx.globalAlpha = Math.min(1, fireStrength);

    // Outer blazing magenta-violet & cyan plasma flame plume
    const flameGrad = ctx.createLinearGradient(0, 0, coneLen, 0);
    flameGrad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
    flameGrad.addColorStop(0.22, 'rgba(0, 245, 212, 0.92)');
    flameGrad.addColorStop(0.58, 'rgba(236, 72, 153, 0.72)');
    flameGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');

    const flickerA = Math.sin(elapsedSec * 28) * 4.5 * scale;
    const flickerB = Math.cos(elapsedSec * 23) * 4.5 * scale;
    ctx.shadowColor = '#00F5D4';
    ctx.shadowBlur = 14 * scale;

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(
      coneLen * 0.45,
      -15 * scale + flickerA,
      coneLen,
      -26 * scale + flickerB
    );
    ctx.lineTo(coneLen * 1.05, flickerA * 0.6);
    ctx.quadraticCurveTo(
      coneLen * 0.45,
      15 * scale - flickerB,
      0,
      0
    );
    ctx.closePath();
    ctx.fillStyle = flameGrad;
    ctx.fill();

    // Inner bright white-cyan jet core
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(coneLen * 0.35, -6 * scale, coneLen * 0.72, flickerA * 0.4);
    ctx.quadraticCurveTo(coneLen * 0.35, 6 * scale, 0, 0);
    ctx.closePath();
    ctx.fillStyle = 'rgba(224, 242, 254, 0.9)';
    ctx.fill();

    // Flying neon fire embers inside the breath stream
    for (let e = 0; e < 9; e += 1) {
      const et = ((elapsedSec * 3.4 + e * 0.14) % 1);
      const ex = et * coneLen * 1.08;
      const spread = (e % 2 === 0 ? 1 : -1) * (2 + et * 18) * scale;
      const ey = spread + Math.sin(elapsedSec * 15 + e) * 2.5 * scale;
      ctx.beginPath();
      ctx.arc(ex, ey, (1.1 + (1 - et) * 1.5) * scale, 0, Math.PI * 2);
      ctx.fillStyle = e % 3 === 0 ? '#FEF08A' : e % 2 === 0 ? '#00F5D4' : '#F472B6';
      ctx.fill();
    }

    ctx.restore();
  }

  // 4. Emerging fierce dragon head with dynamic glance & roaring jaw
  const headSample: SplineSample = {
    x: headX,
    y: headY,
    z: 1,
    tx: ux,
    ty: uy,
    nx: -uy,
    ny: ux,
    s: 0.05,
  };
  drawChineseNeonDragonHead(
    ctx,
    headSample,
    scale * (0.72 + 0.28 * emergeEase),
    elapsedSec,
    Math.min(1, emergeEase * 1.35),
    jawOpen,
    glanceYaw
  );
}

export function drawCleanPassThroughSpark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  strength: number,
  scale: number,
  phase: number
): void {
  if (strength <= 0.02) return;
  const r = (10 + strength * 6) * scale;

  ctx.save();
  ctx.globalAlpha = Math.min(0.85, strength * 0.85);

  // Clean translucent cyan-pink shimmer between 'L' and 'I' with ZERO dark/black fill
  const glowGrad = ctx.createRadialGradient(x, y, 0, x, y, r * 1.35);
  glowGrad.addColorStop(0, 'rgba(224, 242, 254, 0.88)');
  glowGrad.addColorStop(0.4, 'rgba(0, 245, 212, 0.48)');
  glowGrad.addColorStop(0.75, 'rgba(244, 114, 182, 0.22)');
  glowGrad.addColorStop(1, 'rgba(0, 245, 212, 0)');
  ctx.fillStyle = glowGrad;
  ctx.beginPath();
  ctx.arc(x, y, r * 1.35, 0, Math.PI * 2);
  ctx.fill();

  for (let k = 0; k < 4; k += 1) {
    const a = (k / 4) * Math.PI * 2 + phase * 1.4;
    const dist = r * (0.55 + 0.45 * strength);
    ctx.beginPath();
    ctx.arc(x + Math.cos(a) * dist, y + Math.sin(a) * dist, 1.3 * scale, 0, Math.PI * 2);
    ctx.fillStyle = k % 2 === 0 ? '#00F5D4' : '#F472B6';
    ctx.fill();
  }

  ctx.restore();
}

