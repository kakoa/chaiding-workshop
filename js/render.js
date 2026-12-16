/* 拆钉工坊 · 画布渲染（编辑器与试玩共用） */
(function () {
  const NF = window.NF;
  const R = {};

  /* 木板材质不透明度（半透明，可透视下层）。
   * 可在编辑器「关卡设置 → 木板不透明度」滑块实时调整（R.setPlankAlpha），默认 0.72，范围 0.30～0.95；
   * 该值是全局显示设置（存在 UI 偏好 nailforge.ui.v1 的 plankAlpha），编辑器与试玩共用。 */
  R.PLANK_ALPHA_DEFAULT = 0.72;
  R.PLANK_ALPHA_MIN = 0.3;
  R.PLANK_ALPHA_MAX = 0.95;
  R.PLANK_ALPHA = R.PLANK_ALPHA_DEFAULT;
  R.setPlankAlpha = function (v) {
    v = Number(v);
    if (!isFinite(v)) return R.PLANK_ALPHA;
    R.PLANK_ALPHA = Math.round(Math.min(R.PLANK_ALPHA_MAX, Math.max(R.PLANK_ALPHA_MIN, v)) * 100) / 100;
    return R.PLANK_ALPHA;
  };

  /* 木板边缘描边粗细（屏幕像素）：可在编辑器「关卡设置 → 木板轮廓粗细」滑块实时调整（R.setPlankOutline），
   * 默认 1.3（与旧版边线粗细一致），0 = 不画描边；为全局显示设置（存在 UI 偏好 nailforge.ui.v1 的 plankOutline），编辑器与试玩共用。 */
  R.PLANK_OUTLINE_DEFAULT = 1.3;
  R.PLANK_OUTLINE_MIN = 0;
  R.PLANK_OUTLINE_MAX = 4;
  R.PLANK_OUTLINE = R.PLANK_OUTLINE_DEFAULT;
  R.setPlankOutline = function (v) {
    v = Number(v);
    if (!isFinite(v)) return R.PLANK_OUTLINE;
    R.PLANK_OUTLINE = Math.round(Math.min(R.PLANK_OUTLINE_MAX, Math.max(R.PLANK_OUTLINE_MIN, v)) * 10) / 10;
    return R.PLANK_OUTLINE;
  };

  /* 'rgb(r,g,b)' → 'rgba(r,g,b,a)' */
  function fadeRgb(rgb, a) {
    return String(rgb).replace(/^rgb\(/, 'rgba(').replace(/\)$/, ',' + a + ')');
  }
  R.fadeRgb = fadeRgb;

  /* 视图变换：屏幕 = 平移(panX, panY) + 缩放(scale)，始终正立。
   * 试玩时底板上的平台 / 木板 / 钉子绕棋盘中心的旋转在 Play.render 里单独施加，不改变视图。 */
  R.screenToWorld = function (sx, sy, view) {
    return { x: (sx - view.panX) / view.scale, y: (sy - view.panY) / view.scale };
  };

  R.worldToScreen = function (wx, wy, view) {
    return { x: wx * view.scale + view.panX, y: wy * view.scale + view.panY };
  };

  R.applyWorld = function (ctx, view) {
    ctx.save();
    ctx.translate(view.panX, view.panY);
    ctx.scale(view.scale, view.scale);
  };

  R.restore = function (ctx) { ctx.restore(); };

  /* ---------- 画板 ---------- */

  R.drawBoard = function (ctx, level, scale, opts) {
    opts = opts || {};
    const r = 14;
    const s = scale || 1;

    /* 投影 */
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.55)';
    ctx.shadowBlur = 46 / s;
    ctx.shadowOffsetY = 16 / s;
    ctx.fillStyle = '#f4ecdc';
    NF.roundRect(ctx, 0, 0, level.width, level.height, r);
    ctx.fill();
    ctx.restore();

    /* 纸面渐变 */
    const g = ctx.createLinearGradient(0, 0, level.width * 0.28, level.height);
    g.addColorStop(0, '#f9f2e5');
    g.addColorStop(0.55, '#f6eddd');
    g.addColorStop(1, '#efe3cf');
    ctx.fillStyle = g;
    NF.roundRect(ctx, 0, 0, level.width, level.height, r);
    ctx.fill();

    /* 纸面暗角 */
    const vg = ctx.createRadialGradient(
      level.width / 2, level.height / 2, Math.min(level.width, level.height) * 0.3,
      level.width / 2, level.height / 2, Math.max(level.width, level.height) * 0.78
    );
    vg.addColorStop(0, 'rgba(120,85,40,0)');
    vg.addColorStop(1, 'rgba(120,85,40,.07)');
    ctx.fillStyle = vg;
    NF.roundRect(ctx, 0, 0, level.width, level.height, r);
    ctx.fill();

    if (opts.grid !== false) {
      R.drawGrid(ctx, level, s);
    }

    /* 边框 */
    ctx.strokeStyle = 'rgba(70,45,20,.16)';
    ctx.lineWidth = 1.5 / s;
    NF.roundRect(ctx, 0, 0, level.width, level.height, r);
    ctx.stroke();

    /* 内侧细线 */
    ctx.strokeStyle = 'rgba(255,255,255,.5)';
    ctx.lineWidth = 1 / s;
    NF.roundRect(ctx, 2 / s, 2 / s, level.width - 4 / s, level.height - 4 / s, r - 2);
    ctx.stroke();
  };

  R.drawGrid = function (ctx, level, s) {
    const step = level.grid || 20;
    if (step < 4) return;
    const w = level.width, h = level.height;

    ctx.save();
    NF.roundRect(ctx, 0, 0, w, h, 14);
    ctx.clip();

    ctx.lineWidth = 1 / s;
    ctx.strokeStyle = 'rgba(120,86,44,.075)';
    ctx.beginPath();
    for (let x = step; x < w; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = step; y < h; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();

    const major = step * 5;
    if (major >= 20) {
      ctx.strokeStyle = 'rgba(120,86,44,.14)';
      ctx.beginPath();
      for (let x = major; x < w; x += major) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let y = major; y < h; y += major) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();
    }

    /* 四角刻度 */
    ctx.strokeStyle = 'rgba(110,78,38,.22)';
    ctx.lineWidth = 1.4 / s;
    const t = 16;
    [[0, 0, 1, 1], [w, 0, -1, 1], [0, h, 1, -1], [w, h, -1, -1]].forEach(([x, y, dx, dy]) => {
      ctx.beginPath();
      ctx.moveTo(x + dx * 6, y + dy * 6 + dy * t);
      ctx.lineTo(x + dx * 6, y + dy * 6);
      ctx.lineTo(x + dx * 6 + dx * t, y + dy * 6);
      ctx.stroke();
    });
    ctx.restore();
  };

  /* ---------- 回收线 ---------- */

  R.drawClearZone = function (ctx, level, s, opts) {
    opts = opts || {};
    if (level.winMode !== 'drop') return;
    const y = level.clearY;
    if (y < 0 || y > level.height) return;
    const w = level.width;

    ctx.save();
    NF.roundRect(ctx, 0, 0, w, level.height, 14);
    ctx.clip();

    /* 回收区底色 */
    const g = ctx.createLinearGradient(0, y, 0, level.height);
    g.addColorStop(0, 'rgba(196,88,64,.075)');
    g.addColorStop(1, 'rgba(196,88,64,.015)');
    ctx.fillStyle = g;
    ctx.fillRect(0, y, w, level.height - y);

    /* 斜纹 */
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y, w, level.height - y);
    ctx.clip();
    ctx.strokeStyle = 'rgba(184,80,58,.06)';
    ctx.lineWidth = 1.2 / s;
    const gap = 26 / s;
    for (let x = -level.height; x < w + level.height; x += gap) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (level.height - y), level.height);
      ctx.stroke();
    }
    ctx.restore();

    /* 虚线 */
    ctx.strokeStyle = opts.playing ? 'rgba(196,88,64,.55)' : 'rgba(196,88,64,.78)';
    ctx.lineWidth = (opts.playing ? 1.6 : 1.8) / s;
    ctx.setLineDash([9 / s, 7 / s]);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  };

  R.clearLineChip = function (ctx, level, view, opts) {
    opts = opts || {};
    if (level.winMode !== 'drop') return;
    const p = R.worldToScreen(0, level.clearY, view);
    if (p.y < -30 || p.y > (opts.vh || 99999) + 30) return;
    /* 回收线固定在纸面上不跟着底板转，标签始终跟着回收线左端点（屏幕左缘内侧 10px） */
    chip(ctx, view.panX + 10 * view.scale, p.y, opts.playing ? '回收区' : '回收线', {
      bg: opts.playing ? 'rgba(150,62,45,.82)' : '#b8503c',
      fg: '#fff4ea',
      shadow: true
    });
  };

  /* ---------- 部件 ---------- */

  /* 圆形底板（试玩最底层）：一块画在纸面上的圆形转台，平台 / 木板 / 钉子都放在它上面。
   * 调用方已经在底板坐标系里（绕底板中心旋转过 turn.angle），这里只按底板本地朝向绘制。
   * 外沿刻度、顶部箭头和 120° 等分圆点都是不对称的，转动时能清楚看出底板转了多少。 */
  R.drawBasePlate = function (ctx, o, s) {
    o = o || {};
    s = s || 1;
    const cx = o.x || 0, cy = o.y || 0, R0 = o.r || 0;
    if (!(R0 > 0)) return;
    const active = !!o.active;
    ctx.save();

    /* 盘面：中心浅、边缘略深的暖色半透明圆盘（压在米色纸上，不遮住下面内容） */
    const g = ctx.createRadialGradient(cx - R0 * 0.18, cy - R0 * 0.22, R0 * 0.05, cx, cy, R0);
    g.addColorStop(0, active ? 'rgba(255,222,166,.28)' : 'rgba(255,248,234,.36)');
    g.addColorStop(0.7, 'rgba(232,204,158,.16)');
    g.addColorStop(1, 'rgba(170,122,68,.24)');
    ctx.beginPath();
    ctx.arc(cx, cy, R0, 0, NF.TAU);
    ctx.fillStyle = g;
    ctx.fill();

    /* 外沿（拖动时变琥珀色并发光） */
    ctx.lineWidth = active ? 5 : 3.2;
    ctx.strokeStyle = active ? 'rgba(242,160,61,.9)' : 'rgba(122,84,44,.36)';
    if (active) { ctx.shadowColor = 'rgba(242,160,61,.6)'; ctx.shadowBlur = 24; }
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';

    /* 内圈虚线环（0.87R）+ 细内环（0.62R） */
    ctx.beginPath();
    ctx.arc(cx, cy, R0 * 0.87, 0, NF.TAU);
    ctx.setLineDash([R0 * 0.032, R0 * 0.028]);
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = 'rgba(122,84,44,.22)';
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(cx, cy, R0 * 0.62, 0, NF.TAU);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(122,84,44,.12)';
    ctx.stroke();

    /* 外沿刻度：每 15° 一格，每 90° 加长 */
    ctx.lineCap = 'round';
    for (let i = 0; i < 24; i++) {
      const ang = i * Math.PI / 12;
      const major = i % 6 === 0;
      const r1 = R0 - Math.max(10, R0 * 0.075);
      const r2 = R0 - (major ? Math.max(5, R0 * 0.028) : Math.max(8, R0 * 0.048));
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      ctx.lineTo(cx + Math.cos(ang) * r2, cy + Math.sin(ang) * r2);
      ctx.lineWidth = major ? 3.4 : 2.2;
      ctx.strokeStyle = major ? 'rgba(122,84,44,.44)' : 'rgba(122,84,44,.24)';
      ctx.stroke();
    }

    /* 定位标记：顶部方向箭头（0° 时指向 -y 正上方）+ 另外两个 120° 等分圆点（在 0.62R ~ 0.87R 之间） */
    const mr = R0 * 0.745;
    const asz = Math.max(6, Math.min(13, R0 * 0.037));
    const apexY = cy - mr - asz * 1.15;
    ctx.beginPath();
    ctx.moveTo(cx, apexY);
    ctx.lineTo(cx + asz, apexY + asz * 1.77);
    ctx.lineTo(cx - asz, apexY + asz * 1.77);
    ctx.closePath();
    ctx.fillStyle = active ? '#ffcf85' : 'rgba(242,160,61,.85)';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = 'rgba(120,70,20,.55)';
    ctx.stroke();
    for (let i = 1; i < 3; i++) {
      const ang = -Math.PI / 2 + i * NF.TAU / 3;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(ang) * mr, cy + Math.sin(ang) * mr, Math.max(2.6, Math.min(6.5, R0 * 0.018)), 0, NF.TAU);
      ctx.fillStyle = 'rgba(242,160,61,.62)';
      ctx.fill();
    }

    /* 中心转轴：圆座 + 6 颗螺栓 + 轴心 */
    const hub = Math.max(8, Math.min(34, R0 * 0.096));
    ctx.beginPath();
    ctx.arc(cx, cy, hub, 0, NF.TAU);
    ctx.fillStyle = 'rgba(122,84,44,.13)';
    ctx.fill();
    ctx.lineWidth = 2.8;
    ctx.strokeStyle = 'rgba(122,84,44,.34)';
    ctx.stroke();
    for (let i = 0; i < 6; i++) {
      const ang = i * NF.TAU / 6 + Math.PI / 6;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(ang) * hub * 0.72, cy + Math.sin(ang) * hub * 0.72, Math.max(1.6, hub * 0.1), 0, NF.TAU);
      ctx.fillStyle = 'rgba(122,84,44,.36)';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(3, hub * 0.27), 0, NF.TAU);
    ctx.fillStyle = 'rgba(122,84,44,.5)';
    ctx.fill();
    ctx.restore();
  };

  R.drawAnchor = function (ctx, obj, s, state) {
    state = state || {};
    s = s || 1;
    const A = state.alpha === undefined ? 1 : state.alpha;
    ctx.save();
    ctx.translate(obj.x, obj.y);
    ctx.rotate(obj.angle || 0);
    if (A < 1) ctx.globalAlpha = A;

    const x = -obj.w / 2, y = -obj.h / 2;
    const r = Math.min(4, obj.w / 6, obj.h / 6);

    ctx.shadowColor = 'rgba(30,20,10,.3)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    const g = ctx.createLinearGradient(0, y, 0, y + obj.h);
    g.addColorStop(0, NF.shade(obj.color, 0.08));
    g.addColorStop(1, NF.shade(obj.color, -0.12));
    ctx.fillStyle = g;
    NF.roundRect(ctx, x, y, obj.w, obj.h, r);
    ctx.fill();
    ctx.shadowColor = 'transparent';

    /* 斜纹 */
    ctx.save();
    NF.roundRect(ctx, x, y, obj.w, obj.h, r);
    ctx.clip();
    ctx.strokeStyle = 'rgba(0,0,0,.13)';
    ctx.lineWidth = 1.2 / s;
    ctx.beginPath();
    const gap = 11;
    for (let i = -obj.h; i < obj.w + obj.h; i += gap) {
      ctx.moveTo(x + i, y);
      ctx.lineTo(x + i - obj.h, y + obj.h);
    }
    ctx.stroke();
    ctx.restore();

    /* 边 */
    ctx.strokeStyle = NF.shade(obj.color, -0.32);
    ctx.lineWidth = 1.2 / s;
    NF.roundRect(ctx, x, y, obj.w, obj.h, r);
    ctx.stroke();

    /* 内高光 */
    ctx.strokeStyle = 'rgba(255,255,255,.14)';
    ctx.lineWidth = 1 / s;
    NF.roundRect(ctx, x + 1.5 / s, y + 1.5 / s, obj.w - 3 / s, obj.h - 3 / s, Math.max(1, r - 1));
    ctx.stroke();

    /* 铆栓 */
    if (obj.w > 34 && obj.h > 30) {
      ctx.fillStyle = 'rgba(0,0,0,.24)';
      const bx = 8, by = 8;
      [[x + bx, y + by], [x + obj.w - bx, y + by], [x + bx, y + obj.h - by], [x + obj.w - bx, y + obj.h - by]]
        .forEach(([px, py]) => {
          ctx.beginPath();
          ctx.arc(px, py, 2.1, 0, NF.TAU);
          ctx.fill();
        });
      ctx.fillStyle = 'rgba(255,255,255,.1)';
      [[x + bx - 0.6, y + by - 0.6], [x + obj.w - bx - 0.6, y + by - 0.6], [x + bx - 0.6, y + obj.h - by - 0.6], [x + obj.w - bx - 0.6, y + obj.h - by - 0.6]]
        .forEach(([px, py]) => {
          ctx.beginPath();
          ctx.arc(px, py, 0.9, 0, NF.TAU);
          ctx.fill();
        });
    }

    if (state.selected || state.hover) {
      ctx.strokeStyle = state.selected ? '#f2a03d' : 'rgba(242,160,61,.55)';
      ctx.lineWidth = (state.selected ? 2 : 1.4) / s;
      NF.roundRect(ctx, x - 1 / s, y - 1 / s, obj.w + 2 / s, obj.h + 2 / s, r + 1);
      ctx.stroke();
    }
    ctx.restore();
  };

  /* 木板轮廓路径（局部坐标，原点在木板中心）：矩形 = 小圆角矩形；圆形 = 椭圆；其它形状 = 原始多边形（尖角）。 */
  R.plankPath = function (ctx, obj) {
    const w = obj.w, h = obj.h;
    const shape = obj.shape || 'rect';
    if (shape === 'rect') {
      NF.roundRect(ctx, -w / 2, -h / 2, w, h, Math.min(4.5, h / 4));
      return;
    }
    ctx.beginPath();
    if (shape === 'circle') {
      ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, NF.TAU);
      return;
    }
    const pts = NF.plankLocalPoly(obj);
    if (!pts.length) return;
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
  };

  /* 木板（v1.4 样式）：半透明糖果色渐变板身 + 板内木纹 / 木节 + 同色系细描边；矩形另有顶部白线与端头木纹，非矩形沿内侧加一圈柔和高光。
   * 描边粗细由「木板轮廓粗细」滑块（R.PLANK_OUTLINE，屏幕像素，默认 1.3）控制，0 = 不画描边。 */
  R.drawPlank = function (ctx, obj, s, state) {
    state = state || {};
    s = s || 1;
    const A = state.alpha === undefined ? 1 : state.alpha;
    const bodyA = R.PLANK_ALPHA;
    const isRect = !obj.shape || obj.shape === 'rect';

    ctx.save();
    ctx.translate(obj.x, obj.y);
    ctx.rotate(obj.angle || 0);

    const x = -obj.w / 2, y = -obj.h / 2;
    const r = Math.min(4.5, obj.h / 4);
    const path = function () {
      if (isRect) NF.roundRect(ctx, x, y, obj.w, obj.h, r);
      else R.plankPath(ctx, obj);
    };

    /* 投影（半透明板身 → 轻投影） */
    ctx.globalAlpha = A;
    ctx.shadowColor = 'rgba(74,44,14,.22)';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 3;
    const g = ctx.createLinearGradient(0, y, 0, y + obj.h);
    g.addColorStop(0, fadeRgb(NF.shade(obj.color, 0.17), bodyA));
    g.addColorStop(0.45, fadeRgb(NF.shade(obj.color, 0.05), bodyA));
    g.addColorStop(1, fadeRgb(NF.shade(obj.color, -0.1), bodyA));
    ctx.fillStyle = g;
    path();
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    /* 木纹（裁剪在木板轮廓内） */
    ctx.save();
    path();
    ctx.clip();
    ctx.globalAlpha = A * 0.24;
    ctx.strokeStyle = NF.shade(obj.color, -0.3);
    ctx.lineWidth = Math.max(0.7, 1 / s);
    const line = (yy, amp) => {
      ctx.beginPath();
      ctx.moveTo(x - 4, yy);
      ctx.bezierCurveTo(
        x + obj.w * 0.3, yy + amp,
        x + obj.w * 0.62, yy - amp,
        x + obj.w + 4, yy + amp * 0.4
      );
      ctx.stroke();
    };
    if (obj.h > 22) {
      line(y + obj.h * 0.28, obj.h * 0.09);
      line(y + obj.h * 0.74, obj.h * 0.07);
    } else {
      line(y + obj.h * 0.5, obj.h * 0.08);
    }

    /* 木节 */
    if (obj.h > 26 && obj.w > 70) {
      ctx.globalAlpha = A * 0.16;
      ctx.strokeStyle = NF.shade(obj.color, -0.42);
      ctx.beginPath();
      ctx.ellipse(x + obj.w * 0.24, y + obj.h * 0.5, obj.h * 0.13, obj.h * 0.2, 0.3, 0, NF.TAU);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(x + obj.w * 0.24, y + obj.h * 0.5, obj.h * 0.06, obj.h * 0.1, 0.3, 0, NF.TAU);
      ctx.stroke();
    }
    ctx.restore();

    /* 边缘（略实，让半透明轮廓依然清晰）；粗细由「木板轮廓粗细」滑块（R.PLANK_OUTLINE，屏幕像素）控制，0 = 不画描边 */
    const edgeW = R.PLANK_OUTLINE;
    if (edgeW > 0.05) {
      ctx.globalAlpha = A * 0.88;
      ctx.strokeStyle = NF.shade(obj.color, -0.3);
      ctx.lineWidth = edgeW / s;
      ctx.lineJoin = 'round';
      path();
      ctx.stroke();
    }

    if (isRect) {
      /* 顶部高光 */
      ctx.globalAlpha = A * 0.34;
      ctx.strokeStyle = 'rgba(255,255,255,.9)';
      ctx.lineWidth = 1.1 / s;
      ctx.beginPath();
      const inset = Math.min(r + 2, obj.w / 3);
      ctx.moveTo(x + inset, y + 1.8 / s);
      ctx.lineTo(x + obj.w - inset, y + 1.8 / s);
      ctx.stroke();

      /* 端头木纹 */
      if (obj.w > 30 && obj.h > 12) {
        ctx.globalAlpha = A * 0.26;
        ctx.strokeStyle = NF.shade(obj.color, -0.35);
        ctx.lineWidth = 0.8 / s;
        [x + 4 / s, x + obj.w - 4 / s].forEach(px => {
          ctx.beginPath();
          ctx.moveTo(px, y + obj.h * 0.2);
          ctx.lineTo(px, y + obj.h * 0.8);
          ctx.stroke();
        });
      }
    } else {
      /* 任意形状：沿轮廓内侧加一圈柔和高光 */
      ctx.save();
      path();
      ctx.clip();
      ctx.globalAlpha = A * 0.22;
      ctx.strokeStyle = 'rgba(255,255,255,.95)';
      ctx.lineWidth = 3 / s;
      ctx.lineJoin = 'round';
      path();
      ctx.stroke();
      ctx.restore();
    }
    ctx.globalAlpha = A;

    if (state.selected || state.hover) {
      ctx.lineJoin = 'round';
      ctx.strokeStyle = state.selected ? '#f2a03d' : 'rgba(242,160,61,.55)';
      ctx.lineWidth = (state.selected ? 2 : 1.4) / s;
      if (isRect) {
        NF.roundRect(ctx, x - 1 / s, y - 1 / s, obj.w + 2 / s, obj.h + 2 / s, r + 1);
        ctx.stroke();
      } else {
        path();
        ctx.stroke();
      }
    }
    ctx.restore();
  };

  /* ---------- 灰色剪影（试玩图层窗口的第 5 层预告：只示意形状，不画颜色/材质细节） ---------- */

  R.SILHOUETTE_FILL = 'rgba(96,88,78,.32)';
  R.SILHOUETTE_NAIL = 'rgba(96,88,78,.42)';

  R.drawPlankSilhouette = function (ctx, obj, s) {
    s = s || 1;
    ctx.save();
    ctx.translate(obj.x, obj.y);
    ctx.rotate(obj.angle || 0);
    if (!obj.shape || obj.shape === 'rect') {
      NF.roundRect(ctx, -obj.w / 2, -obj.h / 2, obj.w, obj.h, Math.min(4.5, obj.h / 4));
    } else {
      R.plankPath(ctx, obj);
    }
    ctx.fillStyle = R.SILHOUETTE_FILL;
    ctx.fill();
    ctx.restore();
  };

  R.drawAnchorSilhouette = function (ctx, obj, s) {
    s = s || 1;
    ctx.save();
    ctx.translate(obj.x, obj.y);
    ctx.rotate(obj.angle || 0);
    const r = Math.min(4, obj.w / 6, obj.h / 6);
    NF.roundRect(ctx, -obj.w / 2, -obj.h / 2, obj.w, obj.h, r);
    ctx.fillStyle = 'rgba(96,88,78,.30)';
    ctx.fill();
    ctx.restore();
  };

  R.drawNailSilhouette = function (ctx, nail, s) {
    s = s || 1;
    const r = nail.r || 11;
    ctx.save();
    ctx.translate(nail.x, nail.y);
    ctx.fillStyle = R.SILHOUETTE_NAIL;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.82, 0, NF.TAU);
    ctx.fill();
    ctx.restore();
  };

  /* 形状选择界面里的迷你预览图（norm 为 [-0.5,0.5] 归一化多边形） */
  R.drawShapePreview = function (canvas, norm, color, active, aspect) {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = canvas.clientWidth || 74;
    const ch = canvas.clientHeight || 44;
    const pw = Math.max(1, Math.round(cw * dpr));
    const ph = Math.max(1, Math.round(ch * dpr));
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    if (!norm || !norm.length) return;

    const col = NF.isHexColor(color) ? color : (NF.PLANK_COLORS && NF.PLANK_COLORS[0]) || '#45AEEA';
    const asp = aspect > 0 ? aspect : 1;
    const padX = 9, padY = 7;
    const availW = Math.max(4, cw - padX * 2);
    const availH = Math.max(4, ch - padY * 2);
    let gw = availW, gh = gw / asp;
    if (gh > availH) { gh = availH; gw = gh * asp; }

    const trace = function () {
      ctx.beginPath();
      ctx.moveTo(cw / 2 + norm[0][0] * gw, ch / 2 + norm[0][1] * gh);
      for (let i = 1; i < norm.length; i++) ctx.lineTo(cw / 2 + norm[i][0] * gw, ch / 2 + norm[i][1] * gh);
      ctx.closePath();
    };

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.35)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1.5;
    const g = ctx.createLinearGradient(0, ch / 2 - gh / 2, 0, ch / 2 + gh / 2);
    g.addColorStop(0, fadeRgb(NF.shade(col, 0.2), 0.92));
    g.addColorStop(1, fadeRgb(NF.shade(col, -0.14), 0.92));
    ctx.fillStyle = g;
    trace();
    ctx.fill();
    ctx.restore();

    ctx.lineJoin = 'round';
    ctx.strokeStyle = active ? '#ffd79a' : NF.shade(col, -0.32);
    ctx.lineWidth = active ? 1.6 : 1.1;
    trace();
    ctx.stroke();
  };

  /* ---------- 钉子 ---------- */

  R.drawNail = function (ctx, nail, s, state) {
    state = state || {};
    s = s || 1;
    const r = nail.r || 11;
    ctx.save();
    ctx.translate(nail.x, nail.y);
    if (state.alpha !== undefined) ctx.globalAlpha = state.alpha;

    /* 投影 */
    ctx.fillStyle = 'rgba(60,34,8,.22)';
    ctx.beginPath();
    ctx.ellipse(1.5, 2.5, r * 1.02, r * 0.95, 0, 0, NF.TAU);
    ctx.fill();

    /* 钉帽（带颜色时用彩色漆面，否则金属金） */
    const col = nail.color && NF.isHexColor(nail.color) ? nail.color : null;
    const g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.15, 0, 0, r * 1.1);
    if (col) {
      g.addColorStop(0, fadeRgb(NF.shade(col, 0.52), 1));
      g.addColorStop(0.35, fadeRgb(NF.shade(col, 0.2), 1));
      g.addColorStop(0.72, col);
      g.addColorStop(1, fadeRgb(NF.shade(col, -0.36), 1));
    } else {
      g.addColorStop(0, '#ffedb8');
      g.addColorStop(0.35, '#f0c569');
      g.addColorStop(0.72, '#d99f3e');
      g.addColorStop(1, '#9c6820');
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.82, 0, NF.TAU);
    ctx.fill();

    /* 外圈 */
    ctx.strokeStyle = col ? fadeRgb(NF.shade(col, -0.6), 0.95) : 'rgba(94,58,16,.9)';
    ctx.lineWidth = 1.4 / s;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.82, 0, NF.TAU);
    ctx.stroke();

    /* 内圈压痕 */
    ctx.strokeStyle = col ? 'rgba(255,255,255,.3)' : 'rgba(120,76,22,.45)';
    ctx.lineWidth = 1 / s;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.52, 0, NF.TAU);
    ctx.stroke();

    /* 高光 */
    ctx.strokeStyle = 'rgba(255,255,255,.7)';
    ctx.lineWidth = r * 0.13;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.6, -2.45, -1.45);
    ctx.stroke();

    /* 中心点 */
    ctx.fillStyle = col ? fadeRgb(NF.shade(col, -0.55), 0.75) : 'rgba(96,58,12,.6)';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.13, 0, NF.TAU);
    ctx.fill();

    if (state.unused) {
      ctx.strokeStyle = 'rgba(214,92,68,.9)';
      ctx.lineWidth = 1.3 / s;
      ctx.setLineDash([4 / s, 3 / s]);
      ctx.beginPath();
      ctx.arc(0, 0, r + 6 / s, 0, NF.TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (state.selected) {
      ctx.strokeStyle = '#f2a03d';
      ctx.lineWidth = 2 / s;
      ctx.beginPath();
      ctx.arc(0, 0, r + 3.5 / s, 0, NF.TAU);
      ctx.stroke();
    } else if (state.hover) {
      ctx.strokeStyle = 'rgba(255,236,200,.8)';
      ctx.lineWidth = 1.6 / s;
      ctx.beginPath();
      ctx.arc(0, 0, r + 2.5 / s, 0, NF.TAU);
      ctx.stroke();
    }

    ctx.restore();
  };

  /* ---------- UI 小组件（屏幕坐标） ---------- */

  function chip(ctx, x, y, text, opts) {
    opts = opts || {};
    const font = opts.font || '600 10.5px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.save();
    ctx.font = font;
    const tw = ctx.measureText(text).width;
    const padX = opts.padX || 9;
    const padY = opts.padY || 5;
    const h = opts.h || 20;
    const w = tw + padX * 2;
    let bx = x;
    if (opts.align === 'center') bx = x - w / 2;
    if (opts.align === 'right') bx = x - w;
    const by = y - h / 2;
    ctx.beginPath();
    NF.roundRect(ctx, bx, by, w, h, opts.radius || 6);
    if (opts.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,.35)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
    }
    ctx.fillStyle = opts.bg || 'rgba(30,23,16,.92)';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    if (opts.border) {
      ctx.strokeStyle = opts.border;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = opts.fg || '#f3ead9';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, bx + w / 2, by + h / 2 + 0.5);
    ctx.restore();
    return { x: bx, y: by, w: w, h: h };
  }
  R.chip = chip;

  R.drawSelectionHandles = function (ctx, obj, view) {
    const corners = NF.rectCorners(obj).map(p => R.worldToScreen(p.x, p.y, view));
    const topMid = {
      x: (corners[0].x + corners[1].x) / 2,
      y: (corners[0].y + corners[1].y) / 2
    };
    const hw = obj.w / 2, hh = obj.h / 2;
    const localRot = NF.localToWorld(0, -hh - 30 / view.scale, obj);
    const rot = R.worldToScreen(localRot.x, localRot.y, view);

    ctx.save();
    ctx.strokeStyle = 'rgba(242,160,61,.75)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(topMid.x, topMid.y);
    ctx.lineTo(rot.x, rot.y);
    ctx.stroke();

    /* 旋转手柄 */
    ctx.beginPath();
    ctx.arc(rot.x, rot.y, 8, 0, NF.TAU);
    ctx.fillStyle = '#ffe6bd';
    ctx.fill();
    ctx.strokeStyle = '#c77e24';
    ctx.stroke();
    ctx.strokeStyle = '#8a5411';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(rot.x, rot.y, 4, -0.6, 4.4);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(rot.x + 2.2, rot.y - 3.4);
    ctx.lineTo(rot.x + 4.4, rot.y - 1.6);
    ctx.lineTo(rot.x + 1.4, rot.y - 0.6);
    ctx.stroke();

    /* 四角手柄 */
    corners.forEach(p => {
      ctx.beginPath();
      NF.roundRect(ctx, p.x - 4.5, p.y - 4.5, 9, 9, 2.5);
      ctx.fillStyle = '#fff8ea';
      ctx.fill();
      ctx.strokeStyle = '#c77e24';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    });
    ctx.restore();
    return { corners: corners, rotate: rot, topMid: topMid };
  };

  NF.Render = R;
})();
