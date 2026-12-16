/* 拆钉工坊 · 通用工具函数 */
(function () {
  const NF = (window.NF = window.NF || {});

  NF.TAU = Math.PI * 2;
  NF.DEG = Math.PI / 180;

  NF.uid = function (prefix) {
    return (prefix || 'o') + '_' + Math.random().toString(36).slice(2, 8);
  };

  NF.clamp = function (v, a, b) {
    return Math.max(a, Math.min(b, v));
  };

  NF.num = function (v, def, min, max) {
    v = Number(v);
    if (!isFinite(v)) v = def;
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    return v;
  };

  NF.clone = function (obj) {
    return JSON.parse(JSON.stringify(obj));
  };

  NF.round = function (v, d) {
    const p = Math.pow(10, d || 0);
    return Math.round(v * p) / p;
  };

  NF.normAngle = function (a) {
    a = a % NF.TAU;
    if (a > Math.PI) a -= NF.TAU;
    if (a < -Math.PI) a += NF.TAU;
    return a;
  };

  NF.snapTo = function (v, grid) {
    if (!grid || grid < 2) return v;
    return Math.round(v / grid) * grid;
  };

  NF.rotate = function (x, y, angle) {
    const c = Math.cos(angle), s = Math.sin(angle);
    return { x: x * c - y * s, y: x * s + y * c };
  };

  NF.localToWorld = function (lx, ly, obj) {
    const p = NF.rotate(lx, ly, obj.angle || 0);
    return { x: obj.x + p.x, y: obj.y + p.y };
  };

  NF.worldToLocal = function (wx, wy, obj) {
    const p = NF.rotate(wx - obj.x, wy - obj.y, -(obj.angle || 0));
    return p;
  };

  /* 点是否在带旋转的矩形内 */
  NF.pointInRect = function (px, py, obj) {
    const p = NF.worldToLocal(px, py, obj);
    return Math.abs(p.x) <= obj.w / 2 && Math.abs(p.y) <= obj.h / 2;
  };

  /* 圆（钉帽）是否与带旋转的矩形相交 */
  NF.circleOverlapsRect = function (cx, cy, r, obj) {
    const p = NF.worldToLocal(cx, cy, obj);
    const qx = NF.clamp(p.x, -obj.w / 2, obj.w / 2);
    const qy = NF.clamp(p.y, -obj.h / 2, obj.h / 2);
    const dx = p.x - qx;
    const dy = p.y - qy;
    return dx * dx + dy * dy <= r * r;
  };

  /* 矩形四角（世界坐标），顺序：左上、右上、右下、左下 */
  NF.rectCorners = function (obj) {
    const hw = obj.w / 2, hh = obj.h / 2;
    const pts = [
      { x: -hw, y: -hh }, { x: hw, y: -hh },
      { x: hw, y: hh }, { x: -hw, y: hh }
    ];
    const a = obj.angle || 0;
    const c = Math.cos(a), s = Math.sin(a);
    return pts.map(p => ({
      x: obj.x + p.x * c - p.y * s,
      y: obj.y + p.x * s + p.y * c
    }));
  };

  /* ---------- 木板形状几何 ----------
   * 形状用归一化坐标 [[x,y],...] 描述，范围 [-0.5, 0.5]，y 向下；绘制/碰撞时乘以 w、h。
   * 内置形状都由标准几何生成（正多边形 / 圆弧 / 圆的并集等），不是照着手绘草图描点。 */

  const NORM_POLY = {
    rect: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]],
    tri: [[0, -0.5], [0.5, 0.5], [-0.5, 0.5]],
    circle: (function () {
      const a = [];
      for (let i = 0; i < 28; i++) {
        const t = (i / 28) * NF.TAU;
        a.push([0.5 * Math.cos(t), 0.5 * Math.sin(t)]);
      }
      return a;
    })(),
    semi: (function () {
      /* 底边贴底，上半椭圆弧；顺时针：左下 → 弧顶 → 右下 → 闭合回左下 */
      const a = [[-0.5, 0.5]];
      const n = 18;
      for (let i = 1; i <= n; i++) {
        const t = Math.PI + (Math.PI * i) / n;
        a.push([NF.round(0.5 * Math.cos(t), 4), NF.round(0.5 + Math.sin(t), 4)]);
      }
      return a;
    })()
  };

  /* 预设形状：按草图整理出的标准几何体 */
  (function buildPresetShapes() {
    const TAU = NF.TAU;
    const round = NF.round;

    /* 去掉相邻重复点（相邻圆弧共用的交点会各出现一次） */
    function clean(pts) {
      const out = [];
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], last = out[out.length - 1];
        if (last && Math.hypot(last[0] - p[0], last[1] - p[1]) < 1e-3) continue;
        out.push([round(p[0], 4), round(p[1], 4)]);
      }
      const first = out[0], last = out[out.length - 1];
      if (out.length > 1 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-3) out.pop();
      return out;
    }

    /* 把自然坐标下的轮廓放进 [-0.5, 0.5]²：uniform=true 时等比缩放（保持标准比例），
     * 否则按包围盒分别拉满（配合 defW/defH 的自然宽高比使用） */
    function fit(pts, uniform) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
      }
      const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
      const hw = Math.max(1e-6, (maxX - minX) / 2), hh = Math.max(1e-6, (maxY - minY) / 2);
      const sx = uniform ? 0.5 / Math.max(hw, hh) : 0.5 / hw;
      const sy = uniform ? sx : 0.5 / hh;
      return clean(pts.map(function (p) { return [(p[0] - cx) * sx, (p[1] - cy) * sy]; }));
    }

    /* 花朵：5 个等大的圆沿圆周均匀排布（每隔 72°），取它们并集的外轮廓 */
    NORM_POLY.flower = (function () {
      const petals = 5, per = 7;
      const k = 1.45;                                   /* 花瓣圆心到中心距离 = k × 花瓣半径 */
      const rp = 0.5 / (k + 1);
      const d = k * rp;
      /* 相邻两圆的外侧交点在花瓣圆上的方向：从「指向相邻花瓣圆心」的方向再偏回 α */
      const alpha = Math.acos(k * Math.sin(Math.PI / petals));
      const half = Math.PI / 2 + Math.PI / petals - alpha; /* 花瓣露在外轮廓上的弧的半张角 */
      const pts = [];
      for (let i = 0; i < petals; i++) {
        const a0 = -Math.PI / 2 + (i * TAU) / petals;
        const cx = d * Math.cos(a0), cy = d * Math.sin(a0);
        for (let j = 0; j <= per; j++) {
          const t = a0 - half + (2 * half * j) / per;
          pts.push([cx + rp * Math.cos(t), cy + rp * Math.sin(t)]);
        }
      }
      return fit(pts, true);
    })();

    /* 四角星：外顶点与内凹点交替（8 个顶点），内凹半径 = 0.38 × 外顶点半径 */
    NORM_POLY.star4 = (function () {
      const pts = [];
      for (let i = 0; i < 8; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 4;
        const r = i % 2 === 0 ? 0.5 : 0.5 * 0.38;
        pts.push([r * Math.cos(a), r * Math.sin(a)]);
      }
      return clean(pts);
    })();

    /* 月牙：外圆挖去一个向右偏移的切圆，开口朝右；外弧与内弧在上下两个尖角处相接 */
    NORM_POLY.moon = (function () {
      const R = 1, c = 0.42, r = 1.06;                  /* 外圆半径、切圆圆心偏移、切圆半径 */
      const xi = (c * c + R * R - r * r) / (2 * c);     /* 两圆交点的 x（月牙最右端） */
      const yi = Math.sqrt(R * R - xi * xi);
      const phi = Math.atan2(yi, xi);                   /* 尖角在外圆上的极角 */
      const beta = Math.atan2(yi, xi - c);              /* 尖角在切圆上的极角 */
      const pts = [];
      const nOut = 18, nIn = 14;
      /* 外弧：从下尖角绕过左侧到上尖角 */
      for (let i = 0; i <= nOut; i++) {
        const t = phi + ((TAU - 2 * phi) * i) / nOut;
        pts.push([R * Math.cos(t), R * Math.sin(t)]);
      }
      /* 内弧：从上尖角沿切圆左侧回到下尖角 */
      for (let i = 0; i <= nIn; i++) {
        const t = -beta - ((TAU - 2 * beta) * i) / nIn;
        pts.push([c + r * Math.cos(t), r * Math.sin(t)]);
      }
      return fit(pts, false);
    })();

    /* 沙漏：上下两条等宽的横边，两侧斜着收腰到正中（六边形） */
    NORM_POLY.hourglass = [
      [-0.5, -0.5], [0.5, -0.5], [0.12, 0], [0.5, 0.5], [-0.5, 0.5], [-0.12, 0]
    ];

    /* 五角星：正五角星，内凹半径 = (3 − √5) / 2 × 外顶点半径（标准五芒星比例） */
    NORM_POLY.star5 = (function () {
      const R = 0.5, r = R * ((3 - Math.sqrt(5)) / 2);
      const pts = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const rad = i % 2 === 0 ? R : r;
        pts.push([rad * Math.cos(a), rad * Math.sin(a)]);
      }
      return fit(pts, true);
    })();

    /* 梅花 ♣：三片等大的圆叶（圆心成正三角形排布）取并集，下方接一个张开的梯形柄 */
    NORM_POLY.club = (function () {
      const r = 1, d = 0.92 * r;                        /* 叶片半径、叶心到三叶中心的距离 */
      const a = d * Math.cos(Math.PI / 6);
      const T = [0, -d], L = [-a, 0.5 * d], Rt = [a, 0.5 * d];
      const h = Math.sqrt(r * r - 0.75 * d * d);        /* 相邻两圆交点到两圆心中点的距离 */
      const v = 0.5 * d + h;                            /* 三处外凹点离三叶中心的距离 */
      /* 柄：上窄下宽的梯形，底角切一个小斜角 */
      const yt = 1.0, wt = 0.18, yb = 2.16, wb = 0.60, ch = 0.10;
      /* 柄的右侧边与右下叶圆的交点（沿边求根） */
      function edgeHit(cx, cy) {
        const px = wt - cx, py = yt - cy, dx = wb - wt, dy = yb - yt;
        const qa = dx * dx + dy * dy;
        const qb = 2 * (px * dx + py * dy);
        const qc = px * px + py * py - r * r;
        const s = (-qb + Math.sqrt(qb * qb - 4 * qa * qc)) / (2 * qa);
        return [wt + dx * s, yt + dy * s];
      }
      const SR = edgeHit(Rt[0], Rt[1]);
      const SL = [-SR[0], SR[1]];
      function arc(c, from, to, n) {
        const out = [];
        for (let i = 0; i <= n; i++) {
          const t = from + ((to - from) * i) / n;
          out.push([c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]);
        }
        return out;
      }
      const ang = function (c, p) { return Math.atan2(p[1] - c[1], p[0] - c[0]); };
      const VTL = [-v * Math.cos(Math.PI / 6), -0.5 * v];
      const VTR = [v * Math.cos(Math.PI / 6), -0.5 * v];
      const pts = [];
      /* 上叶：从左凹点绕过顶部到右凹点 */
      let a1 = ang(T, VTL), a2 = ang(T, VTR);
      while (a2 < a1) a2 += TAU;
      pts.push.apply(pts, arc(T, a1, a2, 10));
      /* 右下叶：从右凹点绕过右侧、底部到柄的右侧交点 */
      a1 = ang(Rt, VTR); a2 = ang(Rt, SR);
      while (a2 < a1) a2 += TAU;
      pts.push.apply(pts, arc(Rt, a1, a2, 9));
      /* 柄 */
      pts.push([wb, yb - ch], [wb - ch, yb], [-wb + ch, yb], [-wb, yb - ch], [SL[0], SL[1]]);
      /* 左下叶：从柄的左侧交点绕过底部、左侧到左凹点 */
      a1 = ang(L, SL); a2 = ang(L, VTL);
      while (a2 < a1) a2 += TAU;
      pts.push.apply(pts, arc(L, a1, a2, 9));
      return fit(pts, true);
    })();

    /* 葫芦：上下两个相叠的圆，下圆大、上圆小，沿竖直中轴对称 */
    NORM_POLY.gourd = (function () {
      const r2 = 1, r1 = 0.72, D = 1.18;                /* 下圆半径、上圆半径、两圆心距（下圆心在原点） */
      const ya = (D * D + r2 * r2 - r1 * r1) / (2 * D); /* 两圆交点到下圆圆心的竖直距离 */
      const xa = Math.sqrt(r2 * r2 - ya * ya);
      const pts = [];
      const nBig = 17, nSmall = 15;
      /* 下圆：从右侧交点绕过底部到左侧交点 */
      let t0 = Math.atan2(-ya, xa), t1 = Math.atan2(-ya, -xa);
      if (t1 < t0) t1 += TAU;
      for (let i = 0; i <= nBig; i++) {
        const t = t0 + ((t1 - t0) * i) / nBig;
        pts.push([r2 * Math.cos(t), r2 * Math.sin(t)]);
      }
      /* 上圆（圆心 (0, -D)）：从左侧交点绕过顶部到右侧交点 */
      let s0 = Math.atan2(-ya + D, -xa), s1 = Math.atan2(-ya + D, xa);
      if (s1 < s0) s1 += TAU;
      for (let i = 1; i <= nSmall; i++) {
        const t = s0 + ((s1 - s0) * i) / nSmall;
        pts.push([r1 * Math.cos(t), -D + r1 * Math.sin(t)]);
      }
      return fit(pts, false);
    })();

    /* 闪电（Z 形折梁）：三段等厚的水平条，左端一段抬高、右端一段压低，用斜台阶相接 */
    NORM_POLY.zbolt = [
      [-0.5, -0.5], [-0.38, -0.5], [-0.34, -1 / 6], [0.34, -1 / 6], [0.38, 1 / 6], [0.5, 1 / 6],
      [0.5, 0.5], [0.38, 0.5], [0.34, 1 / 6], [-0.34, 1 / 6], [-0.38, -1 / 6], [-0.5, -1 / 6]
    ];
  })();

  NF.SHAPE_DEFS = {
    rect: { name: '矩形', defW: 180, defH: 32 },
    tri: { name: '三角形', defW: 180, defH: 120 },
    circle: { name: '圆形', defW: 130, defH: 130 },
    semi: { name: '半圆', defW: 180, defH: 90 },
    flower: { name: '花朵', defW: 140, defH: 140 },
    star4: { name: '四角星', defW: 135, defH: 180 },
    moon: { name: '月牙', defW: 104, defH: 195 },
    hourglass: { name: '沙漏', defW: 110, defH: 190 },
    star5: { name: '五角星', defW: 150, defH: 150 },
    club: { name: '梅花', defW: 150, defH: 150 },
    gourd: { name: '葫芦', defW: 131, defH: 190 },
    zbolt: { name: '闪电', defW: 280, defH: 90 },
    poly: { name: '自定义', defW: 180, defH: 120 }
  };
  NF.BUILTIN_SHAPES = [
    'rect', 'tri', 'circle', 'semi',
    'flower', 'star4', 'moon', 'hourglass', 'star5', 'club', 'gourd', 'zbolt'
  ];

  NF.shapeNormPoly = function (shape, pts) {
    if (shape === 'poly' && Array.isArray(pts) && pts.length >= 3) return pts;
    return NORM_POLY[shape] || NORM_POLY.rect;
  };

  /* 木板局部坐标多边形（像素） */
  NF.plankLocalPoly = function (obj) {
    const norm = NF.shapeNormPoly(obj.shape || 'rect', obj.pts);
    const out = [];
    for (let i = 0; i < norm.length; i++) out.push({ x: norm[i][0] * obj.w, y: norm[i][1] * obj.h });
    return out;
  };

  /* 木板世界坐标多边形；x / y / angle 可覆盖（试玩时传入物理位置与角度） */
  NF.plankWorldPoly = function (obj, x, y, angle) {
    const cx = x === undefined ? obj.x : x;
    const cy = y === undefined ? obj.y : y;
    const a = angle === undefined ? (obj.angle || 0) : angle;
    const c = Math.cos(a), s = Math.sin(a);
    const local = NF.plankLocalPoly(obj);
    return local.map(function (p) {
      return { x: cx + p.x * c - p.y * s, y: cy + p.x * s + p.y * c };
    });
  };

  NF.pointInPoly = function (px, py, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  };

  function distToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
  }
  NF.distToSegment = distToSegment;

  /* 点是否落在木板内（考虑形状与旋转） */
  NF.pointInPlank = function (px, py, obj) {
    const l = NF.worldToLocal(px, py, obj);
    const shape = obj.shape || 'rect';
    if (shape === 'rect') return Math.abs(l.x) <= obj.w / 2 && Math.abs(l.y) <= obj.h / 2;
    if (shape === 'circle') {
      const u = l.x / (obj.w / 2), v = l.y / (obj.h / 2);
      return u * u + v * v <= 1;
    }
    const poly = NF.plankLocalPoly(obj);
    if (NF.pointInPoly(l.x, l.y, poly)) return true;
    /* 边缘容差：点在轮廓线上也算命中 */
    const tol = 1.5;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if (distToSegment(l.x, l.y, a.x, a.y, b.x, b.y) <= tol) return true;
    }
    return false;
  };

  NF.pointInObj = function (px, py, obj) {
    return obj.type === 'plank' ? NF.pointInPlank(px, py, obj) : NF.pointInRect(px, py, obj);
  };

  /* 圆（钉帽）是否与木板（任意形状）相交 */
  NF.circleOverlapsPlank = function (cx, cy, r, obj) {
    const shape = obj.shape || 'rect';
    if (shape === 'rect') return NF.circleOverlapsRect(cx, cy, r, obj);
    const l = NF.worldToLocal(cx, cy, obj);
    if (shape === 'circle') {
      /* 椭圆：按两轴分别外扩钉帽半径做近似 */
      const u = l.x / (obj.w / 2 + r), v = l.y / (obj.h / 2 + r);
      return u * u + v * v <= 1;
    }
    const poly = NF.plankLocalPoly(obj);
    if (NF.pointInPoly(l.x, l.y, poly)) return true;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if (distToSegment(l.x, l.y, a.x, a.y, b.x, b.y) <= r) return true;
    }
    return false;
  };

  /* 多边形有向面积（鞋带公式） */
  NF.polygonArea = function (pts) {
    let a = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      a += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
    }
    return a / 2;
  };

  NF.polygonConvex = function (points) {
    const n = points.length;
    if (n < 3) return false;
    let sign = 0;
    for (let i = 0; i < n; i++) {
      const a = points[i], b = points[(i + 1) % n], c = points[(i + 2) % n];
      const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(cr) < 1e-7) continue;
      const s = cr > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (s !== sign) return false;
    }
    return sign !== 0 && Math.abs(NF.polygonArea(points)) > 1e-3;
  };

  /* 凸包（单调链，返回逆时针顶点） */
  NF.convexHull = function (points) {
    const pts = points.map(function (p) { return { x: p.x, y: p.y }; })
      .sort(function (a, b) { return a.x - b.x || a.y - b.y; });
    if (pts.length <= 2) return pts;
    const cr = function (o, a, b) { return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x); };
    const lower = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      while (lower.length >= 2 && cr(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (upper.length >= 2 && cr(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  };

  function pointInTriangle(p, a, b, c) {
    const d1 = (p.x - b.x) * (a.y - b.y) - (a.x - b.x) * (p.y - b.y);
    const d2 = (p.x - c.x) * (b.y - c.y) - (b.x - c.x) * (p.y - c.y);
    const d3 = (p.x - a.x) * (c.y - a.y) - (c.x - a.x) * (p.y - a.y);
    const neg = d1 < 0 || d2 < 0 || d3 < 0;
    const pos = d1 > 0 || d2 > 0 || d3 > 0;
    return !(neg && pos);
  }

  /* 耳切法三角剖分：简单多边形（可凹）→ 若干三角形；失败返回 [] */
  NF.triangulate = function (points) {
    const pts = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[i], last = pts[pts.length - 1];
      if (last && Math.hypot(last.x - p.x, last.y - p.y) < 1e-6) continue;
      pts.push({ x: p.x, y: p.y });
    }
    while (pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1e-6) pts.pop();
    const n = pts.length;
    if (n < 3) return [];
    let area2 = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      area2 += a.x * b.y - b.x * a.y;
    }
    if (Math.abs(area2) < 1e-3) return [];
    const idx = [];
    for (let i = 0; i < n; i++) idx.push(i);
    if (area2 < 0) idx.reverse();   /* 统一成逆时针 */
    const tris = [];
    let guard = 0;
    while (idx.length > 3 && guard++ < 4000) {
      let clipped = false;
      for (let i = 0; i < idx.length; i++) {
        const i0 = idx[(i + idx.length - 1) % idx.length];
        const i1 = idx[i];
        const i2 = idx[(i + 1) % idx.length];
        const a = pts[i0], b = pts[i1], c = pts[i2];
        const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
        if (cross <= 1e-9) continue;   /* 凹顶点或共线 */
        let contains = false;
        for (let k = 0; k < idx.length; k++) {
          const j = idx[k];
          if (j === i0 || j === i1 || j === i2) continue;
          if (pointInTriangle(pts[j], a, b, c)) { contains = true; break; }
        }
        if (contains) continue;
        tris.push([{ x: a.x, y: a.y }, { x: b.x, y: b.y }, { x: c.x, y: c.y }]);
        idx.splice(i, 1);
        clipped = true;
        break;
      }
      if (!clipped) return [];
    }
    if (idx.length === 3) {
      const a = pts[idx[0]], b = pts[idx[1]], c = pts[idx[2]];
      if (Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) > 1e-6) {
        tris.push([{ x: a.x, y: a.y }, { x: b.x, y: b.y }, { x: c.x, y: c.y }]);
      }
    }
    return tris;
  };

  /* ---------- 同层木板重叠检测（分离轴 SAT；凹多边形先三角剖分） ---------- */

  const OVERLAP_EPS = 0.75;   /* 穿透深度超过该值（px）才算重叠：仅边缘相切 / 贴合不算 */
  NF.OVERLAP_EPS = OVERLAP_EPS;

  function polysBBox(poly) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    return { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
  }

  /* 两个凸多边形：所有分离轴上的投影重叠都大于 eps 才算重叠 */
  function convexOverlap(A, B, eps) {
    for (let pi = 0; pi < 2; pi++) {
      const P = pi === 0 ? A : B;
      for (let i = 0; i < P.length; i++) {
        const a = P[i], b = P[(i + 1) % P.length];
        let nx = -(b.y - a.y), ny = b.x - a.x;
        const len = Math.hypot(nx, ny);
        if (len < 1e-9) continue;
        nx /= len; ny /= len;
        let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
        for (let k = 0; k < A.length; k++) {
          const d = A[k].x * nx + A[k].y * ny;
          if (d < minA) minA = d;
          if (d > maxA) maxA = d;
        }
        for (let k = 0; k < B.length; k++) {
          const d = B[k].x * nx + B[k].y * ny;
          if (d < minB) minB = d;
          if (d > maxB) maxB = d;
        }
        if (Math.min(maxA, maxB) - Math.max(minA, minB) <= eps) return false;
      }
    }
    return true;
  }

  function segProperIntersect(a, b, c, d) {
    const o1 = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const o2 = (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x);
    const o3 = (d.x - c.x) * (a.y - c.y) - (d.y - c.y) * (a.x - c.x);
    const o4 = (d.x - c.x) * (b.y - c.y) - (d.y - c.y) * (b.x - c.x);
    return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
  }

  function polyEdgeClear(px, py, poly, eps) {
    if (!NF.pointInPoly(px, py, poly)) return false;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if (distToSegment(px, py, a.x, a.y, b.x, b.y) <= eps) return false;
    }
    return true;
  }

  /* 兜底：多边形无法三角剖分（如自相交）时用「真交叉 + 深度包含」近似判断 */
  function genericOverlap(A, B, eps) {
    for (let i = 0; i < A.length; i++) {
      const a = A[i], b = A[(i + 1) % A.length];
      for (let j = 0; j < B.length; j++) {
        const c = B[j], d = B[(j + 1) % B.length];
        if (segProperIntersect(a, b, c, d)) return true;
      }
    }
    for (let i = 0; i < A.length; i++) if (polyEdgeClear(A[i].x, A[i].y, B, eps)) return true;
    for (let i = 0; i < B.length; i++) if (polyEdgeClear(B[i].x, B[i].y, A, eps)) return true;
    return false;
  }

  function convexParts(poly) {
    if (NF.polygonConvex(poly)) return [poly];
    const tris = NF.triangulate(poly);
    return tris && tris.length ? tris : null;
  }

  /* 两个世界坐标多边形（{x,y} 数组）是否有面积大于阈值的重叠 */
  NF.polysOverlap = function (A, B, eps) {
    if (!A || !B || A.length < 3 || B.length < 3) return false;
    if (eps === undefined) eps = OVERLAP_EPS;
    const ba = polysBBox(A), bb = polysBBox(B);
    if (ba.maxX - eps <= bb.minX || bb.maxX - eps <= ba.minX ||
        ba.maxY - eps <= bb.minY || bb.maxY - eps <= ba.minY) return false;
    const pa = convexParts(A), pb = convexParts(B);
    if (!pa || !pb) return genericOverlap(A, B, eps);
    for (let i = 0; i < pa.length; i++) {
      for (let j = 0; j < pb.length; j++) {
        if (convexOverlap(pa[i], pb[j], eps)) return true;
      }
    }
    return false;
  };

  /* 两块木板（考虑形状与旋转）是否在同一层且重叠 */
  NF.planksOverlap = function (a, b, eps) {
    if (!a || !b || a.type !== 'plank' || b.type !== 'plank') return false;
    if (a.id && b.id && a.id === b.id) return false;
    if ((a.layer || 0) !== (b.layer || 0)) return false;
    return NF.polysOverlap(NF.plankWorldPoly(a), NF.plankWorldPoly(b), eps);
  };

  /* 在关卡 / 对象列表中查找与探针木板（同层）重叠的第一块木板；ignore 为忽略的 id 集合 */
  NF.findPlankOverlap = function (levelOrObjects, probe, ignore) {
    const list = Array.isArray(levelOrObjects) ? levelOrObjects : (levelOrObjects && levelOrObjects.objects) || [];
    const skip = new Set(ignore || []);
    if (probe && probe.id) skip.add(probe.id);
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (!o || o.type !== 'plank' || skip.has(o.id)) continue;
      if (NF.planksOverlap(probe, o)) return o;
    }
    return null;
  };

  /* 自定义形状的归一化顶点校验（[-0.5,0.5]，最多 96 个）；无效返回 null */
  NF.normShapePts = function (pts) {
    if (!Array.isArray(pts)) return null;
    const out = [];
    for (let i = 0; i < pts.length && out.length < 96; i++) {
      const p = pts[i];
      if (!p || typeof p !== 'object') continue;
      const x = Array.isArray(p) ? Number(p[0]) : Number(p.x);
      const y = Array.isArray(p) ? Number(p[1]) : Number(p.y);
      if (!isFinite(x) || !isFinite(y)) continue;
      const nx = NF.round(NF.clamp(x, -0.5, 0.5), 4);
      const ny = NF.round(NF.clamp(y, -0.5, 0.5), 4);
      const last = out[out.length - 1];
      if (last && Math.abs(last[0] - nx) < 0.004 && Math.abs(last[1] - ny) < 0.004) continue;
      out.push([nx, ny]);
    }
    while (out.length > 1) {
      const a = out[0], b = out[out.length - 1];
      if (Math.abs(a[0] - b[0]) < 0.004 && Math.abs(a[1] - b[1]) < 0.004) out.pop();
      else break;
    }
    if (out.length < 3) return null;
    /* 去掉共线点 */
    const cleaned = [];
    for (let i = 0; i < out.length; i++) {
      const a = out[(i + out.length - 1) % out.length], b = out[i], c = out[(i + 1) % out.length];
      const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (Math.abs(cr) < 1e-5) continue;
      cleaned.push([b[0], b[1]]);
    }
    if (cleaned.length < 3) return null;
    let area = 0;
    for (let i = 0, j = cleaned.length - 1; i < cleaned.length; j = i++) {
      area += cleaned[j][0] * cleaned[i][1] - cleaned[i][0] * cleaned[j][1];
    }
    if (Math.abs(area) / 2 < 0.001) return null;
    return cleaned;
  };

  /* 形状库规整：{id, name, pts, aspect} */
  NF.normalizeShapeLib = function (raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const ids = new Set();
    for (let i = 0; i < raw.length; i++) {
      const s = raw[i];
      if (!s || typeof s !== 'object') continue;
      const pts = NF.normShapePts(s.pts);
      if (!pts) continue;
      let id = (typeof s.id === 'string' && s.id.trim()) ? s.id.trim().slice(0, 32) : NF.uid('sh');
      if (ids.has(id)) id = NF.uid('sh');
      ids.add(id);
      const name = (String(s.name === undefined ? '' : s.name).trim() || '自定义形状').slice(0, 12);
      const aspect = NF.round(NF.clamp(NF.num(s.aspect, 1, 0.12, 8), 0.12, 8), 3);
      out.push({ id: id, name: name, pts: pts, aspect: aspect });
      if (out.length >= 48) break;
    }
    return out;
  };

  /* ---------- 画板：手绘折线简化 / 平滑 ---------- */

  /* Ramer–Douglas–Peucker 折线简化 */
  NF.rdp = function (points, tol) {
    if (points.length < 3) return points.slice();
    const keep = new Array(points.length).fill(false);
    keep[0] = keep[points.length - 1] = true;
    const stack = [[0, points.length - 1]];
    while (stack.length) {
      const seg = stack.pop();
      const a = points[seg[0]], b = points[seg[1]];
      let maxD = 0, maxI = -1;
      for (let i = seg[0] + 1; i < seg[1]; i++) {
        const d = distToSegment(points[i].x, points[i].y, a.x, a.y, b.x, b.y);
        if (d > maxD) { maxD = d; maxI = i; }
      }
      if (maxD > tol && maxI > 0) {
        keep[maxI] = true;
        stack.push([seg[0], maxI], [maxI, seg[1]]);
      }
    }
    return points.filter(function (_, i) { return keep[i]; });
  };

  /* 闭合折线简化：以离起点最远的顶点切成两段分别简化 */
  NF.rdpClosed = function (points, tol) {
    const pts = points.slice();
    if (pts.length < 4) return pts;
    let far = 0, farD = -1;
    for (let i = 1; i < pts.length; i++) {
      const d = NF.pointDist(pts[0].x, pts[0].y, pts[i].x, pts[i].y);
      if (d > farD) { farD = d; far = i; }
    }
    const a = NF.rdp(pts.slice(0, far + 1), tol);
    const b = NF.rdp(pts.slice(far).concat([pts[0]]), tol);
    return a.slice(0, a.length - 1).concat(b.slice(0, b.length - 1));
  };

  /* Chaikin 平滑（闭合多边形） */
  NF.chaikinClosed = function (points) {
    const n = points.length, out = [];
    if (n < 3) return points.slice();
    for (let i = 0; i < n; i++) {
      const a = points[i], b = points[(i + 1) % n];
      out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    return out;
  };

  /* ---------- 画板手绘：直线校直 + 平滑曲线拟合 ----------
   * 流程：① 去重、等距重采样成闭环 ② 轻度高斯去抖（只削掉手抖，不伤轮廓）
   *      ③ 在采样点列上直接搜索「直线段」：段内采样点相对弦的偏差 ≤ max(固定值, 比例×弦长)
   *         且弧长/弦长接近 1；贪心挑选互不重叠的最长直线段（短于此不拉直，避免把圆弧拉平）
   *      ④ 直线段之间的间隔分三种处理：
   *         · 尖角：间隔很短且两条直线延长后交于一点，直接把直线接到交点（干脆的角）
   *         · 短衔接：极短间隔用三次贝塞尔小圆角过渡
   *         · 曲线：RDP 取关键点 + 向心 Catmull-Rom 转三次贝塞尔；两端切线对齐相邻直线方向（G1 连续），
   *           但若该处轨迹本身是「贴着直线端点拐过去」的直角，则不强行对齐，保留拐角
   *      ⑤ 按「转角」分配采样点（弦高误差控制密度，弯得越急分得越多），
   *         输出 ≤ 92 点的闭合多边形（与木板形状数据格式一致） */

  /* 闭合点列高斯平滑（周期边界） */
  function closedGauss(pts, sigma) {
    const n = pts.length;
    if (n < 3 || sigma <= 0) return pts.map(function (p) { return { x: p.x, y: p.y }; });
    const rad = Math.max(1, Math.ceil(sigma * 2.6));
    const w = [];
    let wsum = 0;
    for (let k = -rad; k <= rad; k++) {
      const v = Math.exp(-(k * k) / (2 * sigma * sigma));
      w.push(v);
      wsum += v;
    }
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      let sx = 0, sy = 0;
      for (let k = -rad; k <= rad; k++) {
        const p = pts[((i + k) % n + n) % n];
        const ww = w[k + rad];
        sx += p.x * ww;
        sy += p.y * ww;
      }
      out[i] = { x: sx / wsum, y: sy / wsum };
    }
    return out;
  }

  /* 闭合折线按弧长等距重采样 */
  function resampleClosed(pts, step) {
    const n = pts.length;
    let total = 0;
    const seg = new Array(n);
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      seg[i] = d;
      total += d;
    }
    if (total <= 0) return null;
    const count = Math.max(12, Math.min(900, Math.round(total / step)));
    const h = total / count;
    const out = [];
    let si = 0, acc = 0;
    for (let k = 0; k < count; k++) {
      const target = k * h;
      while (si < n - 1 && acc + seg[si] < target) { acc += seg[si]; si++; }
      const t = seg[si] > 1e-9 ? (target - acc) / seg[si] : 0;
      const a = pts[si], b = pts[(si + 1) % n];
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
    return out;
  }

  /* 闭合折线的 RDP：返回保留点在数组中的下标（升序） */
  function rdpClosedIdx(pts, tol) {
    const n = pts.length;
    if (n <= 4) {
      const all = [];
      for (let i = 0; i < n; i++) all.push(i);
      return all;
    }
    let far = 0, farD = -1;
    for (let i = 1; i < n; i++) {
      const dx = pts[i].x - pts[0].x, dy = pts[i].y - pts[0].y;
      const d = dx * dx + dy * dy;
      if (d > farD) { farD = d; far = i; }
    }
    const keep = new Uint8Array(n);
    keep[0] = 1;
    keep[far] = 1;
    /* 两段：0 → far，far → n（n 视为回到 0） */
    const stack = [[0, far], [far, n]];
    while (stack.length) {
      const seg = stack.pop();
      const i0 = seg[0], i1 = seg[1];
      const a = pts[i0 % n], b = pts[i1 % n];
      let maxD = 0, maxI = -1;
      for (let i = i0 + 1; i < i1; i++) {
        const p = pts[i % n];
        const d = distToSegment(p.x, p.y, a.x, a.y, b.x, b.y);
        if (d > maxD) { maxD = d; maxI = i; }
      }
      if (maxD > tol && maxI > i0 && maxI < i1) {
        keep[maxI % n] = 1;
        stack.push([i0, maxI], [maxI, i1]);
      }
    }
    const idx = [];
    for (let i = 0; i < n; i++) if (keep[i]) idx.push(i);
    return idx;
  }

  /* 向心 Catmull-Rom（P1→P2 段）转三次贝塞尔控制点 [P0, B1, B2, P3] */
  function crBezier(p0, p1, p2, p3) {
    const e1 = Math.max(Math.pow(Math.hypot(p1.x - p0.x, p1.y - p0.y), 0.5), 1e-4);
    const e2 = Math.max(Math.pow(Math.hypot(p2.x - p1.x, p2.y - p1.y), 0.5), 1e-4);
    const e3 = Math.max(Math.pow(Math.hypot(p3.x - p2.x, p3.y - p2.y), 0.5), 1e-4);
    const n1 = 3 * e1 * (e1 + e2);
    const n2 = 3 * e3 * (e3 + e2);
    const k1 = e1 * e1, k2 = e2 * e2;
    const b1 = {
      x: (k1 * p2.x - k2 * p0.x + (2 * k1 + 3 * e1 * e2 + k2) * p1.x) / n1,
      y: (k1 * p2.y - k2 * p0.y + (2 * k1 + 3 * e1 * e2 + k2) * p1.y) / n1
    };
    const k3 = e3 * e3;
    const b2 = {
      x: (k3 * p1.x - k2 * p3.x + (2 * k3 + 3 * e3 * e2 + k2) * p2.x) / n2,
      y: (k3 * p1.y - k2 * p3.y + (2 * k3 + 3 * e3 * e2 + k2) * p2.y) / n2
    };
    return [{ x: p1.x, y: p1.y }, b1, b2, { x: p2.x, y: p2.y }];
  }

  const FH = {
    STEP: 3,             /* 重采样步长（px） */
    SIGMA: 1.35,         /* 高斯去抖（采样点个数） */
    RDP_TOL: 2.1,        /* 整圈都是曲线时的关键点提取容差（px） */
    GAP_RDP_TOL: 2.3,    /* 直线之间曲线区的关键点提取容差（px） */
    MAX_ANCHORS: 36,
    LINE_MIN: 34,        /* 直线段最短弦长（px）：短于此不拉直，避免把圆弧拉平 */
    LINE_DEV: 1.45,      /* 直线段内采样点到弦的最小偏差容限（px） */
    LINE_DEV_REL: 0.022, /* 偏差容限随弦长放宽的比例（长边抗手抖） */
    LINE_RATIO: 1.06,    /* 直线段 弧长 / 弦长 上限 */
    CORNER_SIN: 0.24,    /* 两条直线夹角正弦 ≥ 此值（约 14°）才允许按尖角求交点 */
    CORNER_TOL: 3.2,     /* 尖角容差（px）：圆角程度不超过这个值就按尖角交点处理 */
    CORNER_GAP: 26,      /* 只对不超过这么多样本的短间隔做尖角求交 */
    CORNER_MIN_TURN: 0.95, /* 转角 ≥ 此值（约 54°）视为明确拐角，可直接求交 */
    CORNER_SHARP_R: 3.2, /* 或者 圆角半径（间隔弧长 / 转角）≤ 此值（px）也算尖角（小锐角） */
    TAN_ALIGN: 0.25,     /* 曲线端点处轨迹方向与相邻直线方向的余弦 ≥ 此值才做切线对齐 */
    SAG_EPS: 0.35,       /* 曲线采样允许的弦高误差（px），决定基础采样密度 */
    SAG_FINE: 0.07,      /* 富余预算把曲线修到更顺时的弦高误差（px） */
    MAX_PTS: 92
  };

  /* 画板手绘轨迹 → 直线校直 + 平滑曲线拟合后的闭合多边形；无效返回 null */
  NF.finishFreehand = function (raw) {
    if (!Array.isArray(raw) || raw.length < 3) return null;
    /* ① 去掉过近的重复点 */
    const pts = [];
    for (let i = 0; i < raw.length; i++) {
      const p = raw[i], last = pts[pts.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= 1.5) pts.push({ x: p.x, y: p.y });
    }
    if (pts.length > 1) {
      const a = pts[0], b = pts[pts.length - 1];
      if (Math.hypot(a.x - b.x, a.y - b.y) < 1.5) pts.pop();
    }
    if (pts.length < 6) return null;
    let perim = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      perim += Math.hypot(b.x - a.x, b.y - a.y);
    }
    if (perim < 90) return null;

    /* ② 等距重采样 + 轻度高斯去抖 */
    let Q = resampleClosed(pts, FH.STEP);
    if (!Q || Q.length < 12) return null;
    Q = closedGauss(Q, FH.SIGMA);
    const n = Q.length;

    /* ③ 找直线段：从每个采样点出发向后延伸，记录满足「笔直」条件的最远点。
     * 判据：弦长 ≥ LINE_MIN，段内所有采样点到弦的距离 ≤ max(LINE_DEV, LINE_DEV_REL × 弦长)，
     * 且弧长 / 弦长 ≤ LINE_RATIO。
     * 相对容限让长边（一百多像素的手抖直边）也能被拉直；圆弧的弦高随弦长平方增长，
     * 长到 LINE_MIN 之前就会超出容限，不会被误判成直线。
     * 注意不能只靠 RDP 关键点分类：RDP 会把关键点放在圆弧极值处，直线与圆弧的切点
     * 往往落在段中间；这里直接在采样点列上搜索，才能把「直线」完整地找出来。 */
    const cands = [];
    const maxSteps = Math.min(n - 2, 220);
    for (let s = 0; s < n; s++) {
      const A = Q[s];
      let arc = 0, bestE = -1, bestLen = 0;
      for (let e = s + 1; e <= s + maxSteps; e++) {
        const prev = Q[(e - 1) % n], B = Q[e % n];
        arc += Math.hypot(B.x - prev.x, B.y - prev.y);
        const chord = Math.hypot(B.x - A.x, B.y - A.y);
        if (chord < FH.LINE_MIN) continue;
        const allowed = Math.max(FH.LINE_DEV, FH.LINE_DEV_REL * chord);
        let worst = 0;
        for (let i = s + 1; i < e; i++) {
          const p = Q[i % n];
          const d = distToSegment(p.x, p.y, A.x, A.y, B.x, B.y);
          if (d > worst) worst = d;
        }
        if (worst <= allowed && arc <= chord * FH.LINE_RATIO + 0.03) {
          bestE = e; bestLen = chord;
        } else if (worst > allowed * 3 + 5) break;
      }
      if (bestE > s) cands.push({ s: s, e: bestE, len: bestLen });
    }
    /* 贪心挑选互不重叠的最长直线段 */
    cands.sort(function (a, b) { return b.len - a.len; });
    const used = new Uint8Array(n);
    const runs = [];
    for (let c = 0; c < cands.length; c++) {
      const cd = cands[c];
      let clash = false;
      for (let i = cd.s; i <= cd.e; i++) if (used[i % n]) { clash = true; break; }
      if (clash) continue;
      for (let i = cd.s; i <= cd.e; i++) used[i % n] = 1;
      runs.push(cd);
    }
    runs.sort(function (a, b) { return a.s - b.s; });

    /* ④ 组装路径：直线段保持笔直；直线之间的曲线区用向心 Catmull-Rom 拟合，
     * 曲线两端切线对齐相邻直线方向（G1 连续），转折处平滑过渡 */
    const outSpans = [];
    function unit(ax, ay, bx, by) {
      const l = Math.hypot(bx - ax, by - ay);
      return l > 1e-6 ? { x: (bx - ax) / l, y: (by - ay) / l } : { x: 1, y: 0 };
    }
    function smoothJoin(c0, uIn, c1, uOut) {
      /* 极短衔接段：三次贝塞尔，两端切线分别对齐前后直线 */
      const L = Math.hypot(c1.x - c0.x, c1.y - c0.y);
      if (L <= 0.2) return;
      outSpans.push({
        type: 'bez',
        pts: [
          { x: c0.x, y: c0.y },
          { x: c0.x + uIn.x * L / 3, y: c0.y + uIn.y * L / 3 },
          { x: c1.x - uOut.x * L / 3, y: c1.y - uOut.y * L / 3 },
          { x: c1.x, y: c1.y }
        ]
      });
    }

    if (!runs.length) {
      /* 整圈都是曲线：RDP 关键点 + 周期向心 Catmull-Rom */
      let tol = FH.RDP_TOL;
      let idx = rdpClosedIdx(Q, tol);
      let guard = 0;
      while (idx.length > FH.MAX_ANCHORS && guard++ < 6) {
        tol *= 1.32;
        idx = rdpClosedIdx(Q, tol);
      }
      const S = idx.length;
      if (S < 3) return null;
      const nodes = idx.map(function (i) { return Q[i]; });
      for (let k = 0; k < S; k++) {
        outSpans.push({
          type: 'bez',
          pts: crBezier(nodes[(k - 1 + S) % S], nodes[k], nodes[(k + 1) % S], nodes[(k + 2) % S])
        });
      }
    } else {
      const R = runs.length;
      /* 每条直线段的起止点（尖角求交后会被延长/修剪到交点） */
      const lineP = [];
      for (let ri = 0; ri < R; ri++) {
        const run = runs[ri];
        const A = Q[run.s % n], B = Q[run.e % n];
        lineP.push({ a: { x: A.x, y: A.y }, b: { x: B.x, y: B.y } });
      }
      const cornerAt = new Uint8Array(R);
      /* 第一遍：判断每个直线间隔是不是「尖角」——短间隔内所有采样点都贴着
       * 两条直线的延长线交点构成的折线，就把两条直线直接延长到交点，得到干脆的角 */
      for (let ri = 0; ri < R; ri++) {
        const run = runs[ri];
        const nextRun = runs[(ri + 1) % R];
        const gs = run.e;
        const ge = ri + 1 < R ? nextRun.s : nextRun.s + n;
        const li = lineP[ri], lj = lineP[(ri + 1) % R];
        const uIn = unit(li.a.x, li.a.y, li.b.x, li.b.y);
        const uOut = unit(lj.a.x, lj.a.y, lj.b.x, lj.b.y);
        const cr = uIn.x * uOut.y - uIn.y * uOut.x;
        if (Math.abs(cr) < FH.CORNER_SIN || ge - gs > FH.CORNER_GAP) continue;
        /* 只在「明确拐角」处求交：转角够大，或圆角半径（间隔弧长 / 转角）很小。
         * 缓弯圆弧上两段近似直线的弦在间隔处夹角不大、间隔也不短，拉成尖角会出现假棱角 */
        const turn = Math.acos(Math.max(-1, Math.min(1, uIn.x * uOut.x + uIn.y * uOut.y)));
        const sharpR = (ge - gs) * FH.STEP / Math.max(turn, 1e-3);
        if (turn < FH.CORNER_MIN_TURN && sharpR > FH.CORNER_SHARP_R) continue;
        const dx = lj.a.x - li.b.x, dy = lj.a.y - li.b.y;
        const t = (dx * uOut.y - dy * uOut.x) / cr;
        const s = (dx * uIn.y - dy * uIn.x) / cr;   /* X = lj.a + s·uOut */
        const reach = (ge - gs) * FH.STEP + 14;
        if (t < -2 || s > 2 || t > reach || -s > reach) continue;
        const X = { x: li.b.x + uIn.x * t, y: li.b.y + uIn.y * t };
        /* 延长/修剪后两条直线仍要有足够长度 */
        if (Math.hypot(X.x - li.a.x, X.y - li.a.y) < 6) continue;
        if (Math.hypot(lj.b.x - X.x, lj.b.y - X.y) < 6) continue;
        let ok = true;
        for (let i = gs; i <= ge && ok; i++) {
          const p = Q[i % n];
          const d = Math.min(
            distToSegment(p.x, p.y, li.b.x, li.b.y, X.x, X.y),
            distToSegment(p.x, p.y, X.x, X.y, lj.a.x, lj.a.y)
          );
          if (d > FH.CORNER_TOL) ok = false;
        }
        if (!ok) continue;
        li.b = X;
        lj.a = { x: X.x, y: X.y };
        cornerAt[ri] = 1;
      }
      /* 第二遍：按顺序输出 直线 → 间隔（尖角无间隔 / 短衔接 / RDP 关键点 + 向心 Catmull-Rom） */
      for (let ri = 0; ri < R; ri++) {
        const li = lineP[ri];
        outSpans.push({ type: 'line', a: { x: li.a.x, y: li.a.y }, b: { x: li.b.x, y: li.b.y } });
        if (cornerAt[ri]) continue;
        const run = runs[ri];
        const nextRun = runs[(ri + 1) % R];
        const gs = run.e;
        const ge = ri + 1 < R ? nextRun.s : nextRun.s + n;   /* 曲线区采样下标：gs .. ge（可越过 n 回绕） */
        const C0 = li.b, Cm = lineP[(ri + 1) % R].a;
        const uIn = unit(li.a.x, li.a.y, li.b.x, li.b.y);
        const lj = lineP[(ri + 1) % R];
        const uOut = unit(lj.a.x, lj.a.y, lj.b.x, lj.b.y);
        if (ge - gs <= 1) {
          /* 相邻直线夹一个浅角：极小圆角衔接 */
          smoothJoin(C0, uIn, Cm, uOut);
          continue;
        }
        const gapPts = [];
        for (let i = gs; i <= ge; i++) gapPts.push(Q[i % n]);
        let tol = FH.GAP_RDP_TOL;
        let anchors = NF.rdp(gapPts, tol);
        let guard = 0;
        while (anchors.length > 24 && guard++ < 5) {
          tol *= 1.35;
          anchors = NF.rdp(gapPts, tol);
        }
        const r = anchors.length - 1;
        if (r <= 0) { smoothJoin(C0, uIn, Cm, uOut); continue; }
        /* 轨迹在间隔两端的实际走向：轨迹顺着直线方向离开 / 到达时才做切线对齐；
         * 若轨迹是「自己先拐过来、再贴到直线端点」（例如手绘直角的小圆角落在间隔里），
         * 强行对齐会把圆角拉成鼓包，此时保留轨迹原本的走向，拐角自然留在端点处 */
        const wEnd = Math.max(1, Math.min(3, Math.floor((ge - gs) / 2)));
        const vsx = Q[(gs + wEnd) % n].x - Q[gs % n].x, vsy = Q[(gs + wEnd) % n].y - Q[gs % n].y;
        const vex = Q[ge % n].x - Q[(ge - wEnd) % n].x, vey = Q[ge % n].y - Q[(ge - wEnd) % n].y;
        const vsl = Math.hypot(vsx, vsy), vel = Math.hypot(vex, vey);
        const allowIn = vsl > 1e-6 && (vsx * uIn.x + vsy * uIn.y) / vsl > FH.TAN_ALIGN;
        const allowOut = vel > 1e-6 && (vex * uOut.x + vey * uOut.y) / vel > FH.TAN_ALIGN;
        for (let j = 0; j < r; j++) {
          const P1 = anchors[j], P2 = anchors[j + 1];
          const P0 = j > 0 ? anchors[j - 1] : { x: P1.x - (P2.x - P1.x), y: P1.y - (P2.y - P1.y) };
          const P3 = j + 2 <= r ? anchors[j + 2] : { x: P2.x + (P2.x - P1.x), y: P2.y + (P2.y - P1.y) };
          const bp = crBezier(P0, P1, P2, P3);
          const L = Math.hypot(P2.x - P1.x, P2.y - P1.y);
          if (j === 0 && allowIn) bp[1] = { x: P1.x + uIn.x * L / 3, y: P1.y + uIn.y * L / 3 };
          if (j === r - 1 && allowOut) bp[2] = { x: P2.x - uOut.x * L / 3, y: P2.y - uOut.y * L / 3 };
          outSpans.push({ type: 'bez', pts: bp });
        }
      }
    }

    /* ⑤ 采样：总顶点数 ≤ MAX_PTS。
     * 每段贝塞尔先按「控制多边形总转角 + 长度」比例分配，并用弦高误差（SAG_EPS）
     * 换算出的软上限限制单段密度；剩余预算按「转角 / 段数²」的边际收益贪心分配
     * （弯得越急分到的顶点越多），直到各段达到按长度计算的硬上限。 */
    const bezList = [];
    for (let i = 0; i < outSpans.length; i++) {
      const sp = outSpans[i];
      sp.n = 0;
      if (sp.type !== 'bez') continue;
      const p = sp.pts;
      const d1 = Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y);
      const d2 = Math.hypot(p[2].x - p[1].x, p[2].y - p[1].y);
      const d3 = Math.hypot(p[3].x - p[2].x, p[3].y - p[2].y);
      const lc = Math.max(0.01, d1 + d2 + d3);
      let turn = 0;
      if (d1 > 0.05 && d2 > 0.05) {
        turn += Math.acos(Math.max(-1, Math.min(1,
          ((p[1].x - p[0].x) * (p[2].x - p[1].x) + (p[1].y - p[0].y) * (p[2].y - p[1].y)) / (d1 * d2))));
      }
      if (d2 > 0.05 && d3 > 0.05) {
        turn += Math.acos(Math.max(-1, Math.min(1,
          ((p[2].x - p[1].x) * (p[3].x - p[2].x) + (p[2].y - p[1].y) * (p[3].y - p[2].y)) / (d2 * d3))));
      }
      sp.lc = lc; sp.turn = turn;
      sp.w = turn + lc / 260;
      const rEst = lc / Math.max(turn, 0.05);
      const capLen = Math.max(1, Math.floor(lc / 2.4));
      let capSoft;
      if (turn < 0.06) {
        capSoft = Math.min(2, capLen);
      } else {
        const dmax = Math.max(0.07, Math.sqrt(8 * FH.SAG_EPS / Math.max(2, rEst)));
        capSoft = Math.max(1, Math.ceil(turn / dmax) - 1);
      }
      sp.capSoft = Math.max(0, Math.min(24, capLen, capSoft));
      /* 硬上限：剩余预算只用来把曲线修得更顺（弦高误差 SAG_FINE 以内），
       * 不会把一段缓弯硬塞成几十个点 */
      let capFine = sp.capSoft;
      if (turn >= 0.06) {
        const dFine = Math.max(0.07, Math.sqrt(8 * FH.SAG_FINE / Math.max(2, rEst)));
        capFine = Math.max(sp.capSoft, Math.ceil(turn / dFine) - 1);
      }
      sp.capHard = Math.max(sp.capSoft, Math.min(28, capLen, capFine));
      bezList.push(sp);
    }
    const budget = Math.max(0, FH.MAX_PTS - outSpans.length);
    if (bezList.length && budget > 0) {
      let totalW = 0;
      for (let i = 0; i < bezList.length; i++) totalW += bezList[i].w;
      if (totalW > 0) {
        let used = 0;
        const fracs = [];
        for (let i = 0; i < bezList.length; i++) {
          const rawN = budget * bezList[i].w / totalW;
          const base = Math.min(bezList[i].capSoft, Math.floor(rawN));
          bezList[i].n = base;
          used += base;
          fracs.push({ i: i, f: rawN - Math.floor(rawN) });
        }
        fracs.sort(function (a, b) { return b.f - a.f; });
        let progress = true;
        while (used < budget && progress) {
          progress = false;
          for (let j = 0; j < fracs.length && used < budget; j++) {
            const bz = bezList[fracs[j].i];
            if (bz.n < bz.capSoft) { bz.n++; used++; progress = true; }
          }
        }
        /* 剩余预算：每次把 1 个点加给「转角 / 段数²」最大的曲线段 */
        while (used < budget) {
          let best = null, bestGain = 1e-9;
          for (let j = 0; j < bezList.length; j++) {
            const bz = bezList[j];
            if (bz.n >= bz.capHard || bz.turn < 0.06) continue;
            const gain = bz.turn / ((bz.n + 1) * (bz.n + 2));
            if (gain > bestGain) { bestGain = gain; best = bz; }
          }
          if (!best) break;
          best.n++; used++;
        }
      }
    }

    const first = outSpans[0];
    const p0 = first.type === 'line' ? first.a : first.pts[0];
    const poly = [{ x: p0.x, y: p0.y }];
    for (let s = 0; s < outSpans.length; s++) {
      const sp = outSpans[s];
      if (sp.type === 'bez') {
        const bp = sp.pts, cnt = sp.n;
        for (let t = 1; t <= cnt; t++) {
          const u = t / (cnt + 1), v = 1 - u;
          const b0 = v * v * v, b1 = 3 * v * v * u, b2 = 3 * v * u * u, b3 = u * u * u;
          poly.push({
            x: b0 * bp[0].x + b1 * bp[1].x + b2 * bp[2].x + b3 * bp[3].x,
            y: b0 * bp[0].y + b1 * bp[1].y + b2 * bp[2].y + b3 * bp[3].y
          });
        }
        if (s < outSpans.length - 1) poly.push({ x: bp[3].x, y: bp[3].y });
      } else if (s < outSpans.length - 1) {
        poly.push({ x: sp.b.x, y: sp.b.y });
      }
    }

    /* 清理相邻过近点并闭合 */
    const clean = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], last = clean[clean.length - 1];
      if (last && Math.hypot(p.x - last.x, p.y - last.y) < 0.35) continue;
      clean.push({ x: NF.round(p.x, 2), y: NF.round(p.y, 2) });
    }
    while (clean.length > 3) {
      const a = clean[0], b = clean[clean.length - 1];
      if (Math.hypot(a.x - b.x, a.y - b.y) < 0.35) clean.pop();
      else break;
    }
    if (clean.length < 3) return null;
    if (Math.abs(NF.polygonArea(clean)) < 120) return null;
    return clean;
  };

  /* 画板绘制点（画板逻辑像素）→ 归一化形状 {pts, aspect} */
  NF.normalizeDrawnShape = function (pts) {
    if (!Array.isArray(pts) || pts.length < 3) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!isFinite(p.x) || !isFinite(p.y)) return null;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const bw = maxX - minX, bh = maxY - minY;
    if (bw < 14 || bh < 14) return null;
    if (Math.abs(NF.polygonArea(pts)) < 160) return null;
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const clean = NF.normShapePts(pts.map(function (p) { return [(p.x - cx) / bw, (p.y - cy) / bh]; }));
    if (!clean) return null;
    return { pts: clean, aspect: NF.round(NF.clamp(bw / bh, 0.12, 8), 3) };
  };

  /* 找出同层被钉子覆盖的部件（编辑器与试玩共用同一规则：钉子只作用于所在图层）
   * 钉帽半径会乘上关卡的「钉子大小」倍率（level.nailScale，见 NF.nailRadius） */
  NF.bodiesUnderNail = function (level, nail) {
    const planks = [], anchors = [];
    const r = NF.nailRadius(nail, level);
    const nl = nail.layer || 0;
    for (const obj of level.objects) {
      if (obj.type !== 'plank' && obj.type !== 'anchor') continue;
      if ((obj.layer || 0) !== nl) continue;
      const hit = obj.type === 'plank'
        ? NF.circleOverlapsPlank(nail.x, nail.y, r, obj)
        : NF.circleOverlapsRect(nail.x, nail.y, r, obj);
      if (hit) (obj.type === 'plank' ? planks : anchors).push(obj);
    }
    return { planks, anchors };
  };

  NF.nailUseful = function (level, nail) {
    return NF.bodiesUnderNail(level, nail).planks.length > 0;
  };

  NF.fmtTime = function (ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + ':' + String(s).padStart(2, '0');
  };

  NF.debounce = function (fn, wait) {
    let t = null;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), wait);
    };
  };

  NF.hexToRgb = function (hex) {
    let h = String(hex || '').replace('#', '');
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const n = parseInt(h, 16);
    if (!isFinite(n)) return { r: 160, g: 120, b: 80 };
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  };

  /* percent: -1 ~ 1，正值变亮，负值变暗 */
  NF.shade = function (hex, percent) {
    const { r, g, b } = NF.hexToRgb(hex);
    const t = percent < 0 ? 0 : 255;
    const p = Math.abs(percent);
    const nr = Math.round((t - r) * p + r);
    const ng = Math.round((t - g) * p + g);
    const nb = Math.round((t - b) * p + b);
    return 'rgb(' + nr + ',' + ng + ',' + nb + ')';
  };

  NF.rgba = function (hex, alpha) {
    const { r, g, b } = NF.hexToRgb(hex);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  };

  NF.isHexColor = function (v) {
    return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
  };

  NF.download = function (filename, text, mime) {
    const blob = new Blob([text], { type: mime || 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  NF.today = function () {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
  };

  NF.pointDist = function (x1, y1, x2, y2) {
    const dx = x1 - x2, dy = y1 - y2;
    return Math.sqrt(dx * dx + dy * dy);
  };

  /* 生成圆角矩形路径（ctx.roundRect 兼容兜底） */
  NF.roundRect = function (ctx, x, y, w, h, r) {
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      return;
    }
    const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  };
})();
