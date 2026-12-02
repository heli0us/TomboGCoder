import * as THREE from "three";
import { disposeGroupChildren } from "./toolpathGeometry";

/**
 * 3D 工具モデルの代わりに表示する「3D オニヤンマ（トンボ）」メッシュを構築する。
 * 前羽・後羽は付け根ピボット付きの Group として配置し、60fps ループから羽ばたき更新できる。
 */
export function rebuildTomboToolMesh(group: THREE.Group, diameter: number): void {
  disposeGroupChildren(group);

  const dia = diameter > 0 ? diameter : 8.0;
  const s = Math.max(1.25, Math.min(3.2, dia * 0.22));

  const bodyRoot = new THREE.Group();
  bodyRoot.name = "tombo_body_root";
  // トンボ本体は刃先 (Z=0) のすぐ上をホバリング（進行方向が +Y 向きになるローカル座標）
  bodyRoot.position.set(0, 0, 2.2 * s);

  const blackMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    metalness: 0.35,
    roughness: 0.35,
  });
  const yellowMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0x713f12,
    emissiveIntensity: 0.25,
    metalness: 0.25,
    roughness: 0.3,
  });
  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0x34d399,
    emissive: 0x059669,
    emissiveIntensity: 0.45,
    metalness: 0.6,
    roughness: 0.18,
  });
  const wingMat = new THREE.MeshStandardMaterial({
    color: 0x7dd3fc,
    emissive: 0x0284c7,
    emissiveIntensity: 0.28,
    metalness: 0.2,
    roughness: 0.15,
    transparent: true,
    opacity: 0.56,
    side: THREE.DoubleSide,
  });
  const wingEdgeMat = new THREE.LineBasicMaterial({
    color: 0xe0f2fe,
    transparent: true,
    opacity: 0.78,
  });

  // 1. 頭部 ＋ 大きなエメラルド複眼（+Y 方向が正面）
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.95 * s, 14, 12), blackMat);
  head.position.set(0, 3.0 * s, 0.35 * s);
  bodyRoot.add(head);

  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.72 * s, 14, 12), eyeMat);
    eye.scale.set(0.85, 1.05, 0.95);
    eye.position.set(side * 0.62 * s, 3.25 * s, 0.52 * s);
    bodyRoot.add(eye);
  }

  // 2. 胸部（黒×黄のオニヤンマ模様）
  const thorax = new THREE.Mesh(new THREE.SphereGeometry(1.15 * s, 14, 12), blackMat);
  thorax.scale.set(0.92, 1.35, 0.95);
  thorax.position.set(0, 1.45 * s, 0.2 * s);
  bodyRoot.add(thorax);

  const thoraxStripe = new THREE.Mesh(
    new THREE.CylinderGeometry(1.06 * s, 1.04 * s, 0.48 * s, 14),
    yellowMat,
  );
  thoraxStripe.position.set(0, 1.55 * s, 0.22 * s);
  bodyRoot.add(thoraxStripe);

  // 3. 細長い腹部（黒と黄色のオニヤンマ縞 7 節）
  const segCount = 7;
  for (let i = 0; i < segCount; i++) {
    const t = i / (segCount - 1);
    const rTop = (0.58 - t * 0.26) * s;
    const rBot = (0.54 - t * 0.24) * s;
    const segLen = 1.08 * s;
    const segGeo = new THREE.CylinderGeometry(rTop, rBot, segLen, 10);
    const segMesh = new THREE.Mesh(segGeo, i % 2 === 0 ? blackMat : yellowMat);
    segMesh.position.set(0, -0.3 * s - i * 0.98 * s, (0.12 - t * 0.18) * s);
    bodyRoot.add(segMesh);
  }

  // 尾端の小さな尾毛 2 本
  for (const side of [-1, 1]) {
    const tailTip = new THREE.Mesh(
      new THREE.ConeGeometry(0.14 * s, 0.75 * s, 8),
      blackMat,
    );
    tailTip.rotation.z = Math.PI + side * 0.28;
    tailTip.position.set(side * 0.2 * s, -7.2 * s, -0.06 * s);
    bodyRoot.add(tailTip);
  }

  // 4. 4 枚の半透明な羽（付け根ピボット Group にして羽ばたき回転させる）
  const buildWing = (
    name: string,
    side: -1 | 1,
    len: number,
    chord: number,
    attachY: number,
    sweepAngle: number,
  ): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.name = name;
    pivot.position.set(side * 0.65 * s, attachY, 0.68 * s);

    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.bezierCurveTo(
      side * len * 0.28,
      chord * 0.62,
      side * len * 0.78,
      chord * 0.58,
      side * len,
      chord * 0.08,
    );
    shape.bezierCurveTo(
      side * len * 0.85,
      -chord * 0.55,
      side * len * 0.32,
      -chord * 0.45,
      0,
      -chord * 0.08,
    );
    shape.closePath();

    const wingGeo = new THREE.ShapeGeometry(shape, 14);
    const wingMesh = new THREE.Mesh(wingGeo, wingMat);
    wingMesh.rotation.z = sweepAngle;
    pivot.add(wingMesh);

    const edgePts = shape.getPoints(20).map((p) => new THREE.Vector3(p.x, p.y, 0.02));
    edgePts.push(edgePts[0].clone());
    const edgeLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(edgePts), wingEdgeMat);
    edgeLine.rotation.z = sweepAngle;
    pivot.add(edgeLine);

    return pivot;
  };

  bodyRoot.add(
    buildWing("tombo_wing_fl", -1, 7.6 * s, 1.55 * s, 1.85 * s, -0.14),
    buildWing("tombo_wing_fr", 1, 7.6 * s, 1.55 * s, 1.85 * s, 0.14),
    buildWing("tombo_wing_bl", -1, 6.7 * s, 1.65 * s, 0.85 * s, 0.22),
    buildWing("tombo_wing_br", 1, 6.7 * s, 1.65 * s, 0.85 * s, -0.22),
  );

  // 刃先 (Z=0) を正確に示すエメラルド照準リング
  const tipRingGeo = new THREE.RingGeometry(Math.max(0.25, dia * 0.5 - 0.35), dia * 0.5, 28);
  const tipRingMat = new THREE.MeshBasicMaterial({
    color: 0x34d399,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.85,
  });
  const tipRing = new THREE.Mesh(tipRingGeo, tipRingMat);
  tipRing.position.set(0, 0, 0.05);

  group.add(bodyRoot, tipRing);
}

/** 60fps アニメーションループから呼び出し、3D トンボの羽ばたき＆ホバリングを更新 */
export function animateTomboToolMesh(
  group: THREE.Group,
  nowMs: number,
  isPlaying: boolean,
  headingRad?: number | null,
): void {
  const root = group.getObjectByName("tombo_body_root");
  if (!root) return;

  const t = nowMs * 0.001;
  // 再生中は元気に高速羽ばたき、停止中はゆったりホバリング
  const flapSpeed = isPlaying ? 52 : 24;
  const flapAmp = isPlaying ? 0.52 : 0.24;
  const flapFront = Math.sin(t * flapSpeed) * flapAmp;
  const flapBack = Math.sin(t * flapSpeed + 1.15) * (flapAmp * 0.92);

  const fl = root.getObjectByName("tombo_wing_fl");
  const fr = root.getObjectByName("tombo_wing_fr");
  const bl = root.getObjectByName("tombo_wing_bl");
  const br = root.getObjectByName("tombo_wing_br");
  if (fl) fl.rotation.y = flapFront;
  if (fr) fr.rotation.y = -flapFront;
  if (bl) bl.rotation.y = flapBack;
  if (br) br.rotation.y = -flapBack;

  // わずかな上下ホバリング揺れ
  const baseZ = (root.userData.baseZ as number | undefined) ?? root.position.z;
  if (root.userData.baseZ === undefined) root.userData.baseZ = baseZ;
  root.position.z = baseZ + Math.sin(t * 7.5) * 0.45;

  // 進行方向へ機首 (+Y) を滑らかに向ける
  if (headingRad !== null && headingRad !== undefined && Number.isFinite(headingRad)) {
    const targetRotZ = headingRad - Math.PI * 0.5;
    let diff = targetRotZ - root.rotation.z;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    root.rotation.z += diff * 0.22;
  }
}

/** 3D ビュー上にトンボ（蜻蛉）のシルエットを削り出す秘密の NC プログラム */
export const SECRET_TOMBO_NC_PROGRAM = `%
O7777 (TOMBO SECRET - DRAGONFLY SILHOUETTE)
G90 G40 G49 G80 G17 G21
T01 M06 (EM2 - TOMBO SPECIAL)
G54 G00 X0.0 Y26.0
G43 Z30.0 H01 S12000 M03

(=== HEAD & COMPOUND EYES ===)
G00 X-4.0 Y24.0
G00 Z3.0
G01 Z-1.5 F400.0
G02 X-4.0 Y24.0 I0.0 J3.2 F1200.0
G00 Z5.0
G00 X4.0 Y24.0
G01 Z-1.5 F400.0
G02 X4.0 Y24.0 I0.0 J3.2 F1200.0
G00 Z5.0

(=== THORAX & SLENDER TAIL ===)
G00 X0.0 Y22.0
G01 Z-1.5 F400.0
G01 X-3.2 Y17.0 F1500.0
G01 X-2.6 Y10.0
G01 X-1.6 Y4.0
G01 X-1.4 Y-10.0
G01 X-1.1 Y-26.0
G01 X-0.8 Y-42.0
G01 X0.0 Y-52.0
G01 X0.8 Y-42.0
G01 X1.1 Y-26.0
G01 X1.4 Y-10.0
G01 X1.6 Y4.0
G01 X2.6 Y10.0
G01 X3.2 Y17.0
G01 X0.0 Y22.0
G00 Z5.0

(=== RIGHT FRONT WING ===)
G00 X2.8 Y16.0
G01 Z-1.5 F400.0
G01 X18.0 Y21.5 F1800.0
G01 X38.0 Y24.0
G01 X52.0 Y22.5
G02 X53.5 Y16.5 R4.2
G01 X40.0 Y13.5
G01 X18.0 Y12.5
G01 X2.8 Y13.0
G00 Z5.0

(=== LEFT FRONT WING ===)
G00 X-2.8 Y16.0
G01 Z-1.5 F400.0
G01 X-18.0 Y21.5 F1800.0
G01 X-38.0 Y24.0
G01 X-52.0 Y22.5
G03 X-53.5 Y16.5 R4.2
G01 X-40.0 Y13.5
G01 X-18.0 Y12.5
G01 X-2.8 Y13.0
G00 Z5.0

(=== RIGHT REAR WING ===)
G00 X2.4 Y10.5
G01 Z-1.5 F400.0
G01 X16.0 Y10.0 F1800.0
G01 X34.0 Y7.5
G01 X46.0 Y3.5
G02 X44.5 Y-3.0 R4.0
G01 X30.0 Y-3.5
G01 X14.0 Y0.5
G01 X2.2 Y6.5
G00 Z5.0

(=== LEFT REAR WING ===)
G00 X-2.4 Y10.5
G01 Z-1.5 F400.0
G01 X-16.0 Y10.0 F1800.0
G01 X-34.0 Y7.5
G01 X-46.0 Y3.5
G03 X-44.5 Y-3.0 R4.0
G01 X-30.0 Y-3.5
G01 X-14.0 Y0.5
G01 X-2.2 Y6.5
G00 Z5.0

(=== TAIL STRIPES ===)
G00 X-1.4 Y-4.0
G01 Z-1.5 F400.0
G01 X1.4 Y-4.0 F1500.0
G00 Z5.0
G00 X-1.3 Y-16.0
G01 Z-1.5 F400.0
G01 X1.3 Y-16.0 F1500.0
G00 Z5.0
G00 X-1.1 Y-28.0
G01 Z-1.5 F400.0
G01 X1.1 Y-28.0 F1500.0
G00 Z5.0
G00 X-0.9 Y-38.0
G01 Z-1.5 F400.0
G01 X0.9 Y-38.0 F1500.0
G00 Z30.0

G49 M05
G91 G28 Z0.0
G90
M30
%`;
