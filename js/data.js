/* 拆钉工坊 · 关卡数据、示例与本地存储 */
(function () {
  const NF = window.NF;

  /* 木板色板（8 色 · 糖果亮色；纸面 / 平台 / 钉子 / 底板等其余配色保持原来的暖米色工作台风格）
   * 顺序：晴空蓝（默认）、莓果粉、青草绿、番茄红、蜂蜜黄、甜橙、葡萄紫、薄荷青 */
  NF.PLANK_COLORS = [
    '#45AEEA', '#F25FA0', '#4FC566', '#F25A55',
    '#F8C93E', '#F5872E', '#9276E6', '#2EC4B6'
  ];
  /* 试玩木板配色最多允许的颜色数（自定义配色；默认仍是上面 8 个糖果色） */
  NF.PLANK_PALETTE_MAX = 12;
  /* 平台色板（4 色 · 岩灰，原配色不变） */
  NF.ANCHOR_COLORS = ['#5E554B', '#596166', '#5C6B5A', '#6B5646'];

  /* 试玩时钉子的七种颜色（采集玩法）：红、橙、黄、绿、蓝、紫、粉 */
  NF.NAIL_COLORS = ['#E4584E', '#F08A2E', '#F2C13D', '#5FAE62', '#3F8FD8', '#9B6BD6', '#E577A8'];
  NF.NAIL_COLOR_NAMES = ['红', '橙', '黄', '绿', '蓝', '紫', '粉'];

  /* 旧版木板色板（木色 8 色）→ 糖果亮色木板：读档 / 导入旧关卡时按同一位置自动升级，
   * 其它自定义颜色原样保留。平台色回到原来的岩灰色；v1.3 期间存过的蜜糖棕平台色也一并还原。 */
  NF.LEGACY_PLANK_COLORS = ['#C9965C', '#8C5E3C', '#E2BE8A', '#D2A24C', '#8FA37E', '#D97763', '#7E93A8', '#B98A6E'];
  NF.V13_ANCHOR_COLORS = ['#E09A45', '#C9863C', '#E9AC5C', '#B87A3E'];
  function upgradePlankColor(hex) {
    const i = NF.LEGACY_PLANK_COLORS.indexOf(String(hex || '').toUpperCase());
    return i >= 0 && NF.PLANK_COLORS[i] ? NF.PLANK_COLORS[i] : hex;
  }
  function upgradeAnchorColor(hex) {
    const i = NF.V13_ANCHOR_COLORS.indexOf(String(hex || '').toUpperCase());
    return i >= 0 && NF.ANCHOR_COLORS[i] ? NF.ANCHOR_COLORS[i] : hex;
  }

  NF.MAX_LAYERS = 12;

  /* 画布默认竖屏 9:16（720 × 1280），面向竖屏手机 */
  NF.DEFAULTS = {
    width: 720,
    height: 1280,
    layers: 1,
    gravity: 1,
    winMode: 'drop',
    clearY: 1180,
    grid: 20,
    snap: true,
    nailR: 11,
    nailScale: 1
  };

  /* 关卡级「钉子大小」倍率（关卡设置里的「钉子大小」开关）：
   * 每枚钉子自身的基础半径 r × nailScale = 实际生效半径；试玩里的「缩小钉子」道具会在运行时再减半。 */
  NF.NAIL_SCALE_MIN = 0.5;
  NF.NAIL_SCALE_MAX = 2;
  NF.nailScaleOf = function (level) {
    const s = Number(level && level.nailScale);
    if (!isFinite(s) || s <= 0) return 1;
    return NF.clamp(s, NF.NAIL_SCALE_MIN, NF.NAIL_SCALE_MAX);
  };
  NF.nailRadius = function (nail, level) {
    const base = Math.max(1, Number(nail && nail.r) || NF.DEFAULTS.nailR || 11);
    return Math.max(2, NF.round(base * NF.nailScaleOf(level), 2));
  };

  const PROJECT_KEY = 'nailforge.project.v1';
  const UI_KEY = 'nailforge.ui.v1';

  let levelCounter = 0;
  NF.nextLevelName = function () {
    levelCounter += 1;
    return '关卡 ' + (levelCounter + 2);
  };

  /* ---------- 采集器颜色控制器 ----------
   * 规则按「阶段」配置：阶段按游玩顺序编号，阶段 1 = 最上层（最先拆的层），往下依次为阶段 2、3…
   * 每次生成采集器颜色时，先统计当前阶段各色钉子的剩余数量，再决定颜色：
   *   prob   按此规则选色的概率（0～100%），其余概率纯随机；
   *   max    最多钉子（最简单）：取数量最多的颜色；存在 >6 枚的颜色时必定优先选它；两只采集器可同色；
   *   weight 按数量加权：各颜色被选中的概率与剩余枚数成正比；两只采集器尽量不同色。
   * 另：阶段 1 配置了 max 规则时，开局分色会先给阶段 1 定一个主色并分给可点击的钉子，
   *     保证它就是本阶段最多的颜色（与采集器匹配）。
   *   「开局可点击」的钉子指钉帽完全露出来的钉子：只要有更高图层的木板/平台/钉子盖住钉帽的一部分，
   *     点击时就被上层挡住、点不到（与试玩 findNailAt 的遮挡规则一致）。
   *   下发给玩家的颜色按「3 枚一组」分配：每种颜色的钉子总数都是 3 的倍数（总钉子数也要是 3 的倍数），
   *     这样最后一枚钉子放进采集器时刚好填满，然后过关。
   * 颜色数量限制 limits：{ upto, colors } = 「前 upto 个阶段一共最多出现 colors 种颜色」（累计上限）。
   *     试玩时把 7 种颜色随机排成一个顺序，阶段 s 只用前 k 种（k = 该阶段的上限），
   *     所以越往后颜色池只会扩张（嵌套子集），前面阶段不会冒出后面才解锁的颜色。 */
  NF.COLLECTOR_MODE_NAMES = { max: '最多钉子', weight: '按数量加权' };
  NF.COLLECTOR_MAX_RULES = 24;
  NF.COLLECTOR_MAX_LIMITS = 12;
  NF.COLLECTOR_GUARANTEE_MIN = 7;   /* 「>6 保底」：主色至少 7 枚 */
  NF.COLLECTOR_CLEAR_TWO_MIN = 6;   /* 消掉两只采集器至少要 6 枚同色钉子（3 + 3 槽） */

  NF.normalizeCollector = function (raw) {
    const out = { rules: [], limits: [] };
    const list = raw && Array.isArray(raw.rules) ? raw.rules : [];
    for (let i = 0; i < list.length && out.rules.length < NF.COLLECTOR_MAX_RULES; i++) {
      const r = list[i];
      if (!r || typeof r !== 'object') continue;
      let from = Math.round(NF.num(r.from, 1, 1, NF.MAX_LAYERS));
      let to = Math.round(NF.num(r.to, from, 1, NF.MAX_LAYERS));
      if (to < from) { const t = from; from = to; to = t; }
      out.rules.push({
        from: from,
        to: to,
        mode: r.mode === 'weight' ? 'weight' : 'max',
        prob: Math.round(NF.num(r.prob, 100, 0, 100))
      });
    }
    /* 颜色数量限制：按 upto 升序整理；upto 相同的只留最严（colors 最小）的一条 */
    const rawLim = raw && Array.isArray(raw.limits) ? raw.limits : [];
    const byUpto = {};
    const limits = [];
    for (let i = 0; i < rawLim.length; i++) {
      const it = rawLim[i];
      if (!it || typeof it !== 'object') continue;
      const upto = Math.round(NF.num(it.upto, 1, 1, NF.MAX_LAYERS));
      const colors = Math.round(NF.num(it.colors, NF.NAIL_COLORS.length, 1, NF.NAIL_COLORS.length));
      if (byUpto[upto]) {
        if (colors < byUpto[upto].colors) byUpto[upto].colors = colors;
        continue;
      }
      byUpto[upto] = { upto: upto, colors: colors };
      limits.push(byUpto[upto]);
    }
    limits.sort(function (a, b) { return a.upto - b.upto; });
    out.limits = limits.slice(0, NF.COLLECTOR_MAX_LIMITS);
    return out;
  };

  NF.createLevel = function (opts) {
    opts = opts || {};
    const d = NF.DEFAULTS;
    return {
      id: NF.uid('lv'),
      name: opts.name || '未命名关卡',
      width: opts.width || d.width,
      height: opts.height || d.height,
      layers: NF.clamp(Math.round(opts.layers || d.layers || 1), 1, NF.MAX_LAYERS),
      gravity: d.gravity,
      winMode: d.winMode,
      clearY: opts.clearY || d.clearY,
      grid: d.grid,
      snap: d.snap,
      nailScale: d.nailScale,
      /* 试玩木板配色：随机取色的候选颜色（任意 HEX，1～NF.PLANK_PALETTE_MAX 种，缺省 / 空 = 默认 8 个糖果色） */
      plankPalette: normPlankPalette(opts.plankPalette),
      collector: NF.normalizeCollector(opts.collector),
      objects: opts.objects || []
    };
  };

  NF.createPlank = function (x, y, w, h, color, angle, layer, shape, pts) {
    const p = {
      id: NF.uid('k'),
      type: 'plank',
      x: x, y: y,
      w: Math.max(10, w), h: Math.max(10, h),
      angle: angle || 0,
      color: color || NF.PLANK_COLORS[0],
      layer: Math.max(0, Math.floor(Number(layer) || 0)),
      shape: 'rect'
    };
    if (shape === 'poly') {
      const norm = NF.normShapePts(pts);
      if (norm) { p.shape = 'poly'; p.pts = norm; }
    } else if (shape && shape !== 'rect' && NF.SHAPE_DEFS[shape]) {
      p.shape = shape;
    }
    return p;
  };

  NF.createAnchor = function (x, y, w, h, color, angle, layer) {
    return {
      id: NF.uid('a'),
      type: 'anchor',
      x: x, y: y,
      w: Math.max(10, w), h: Math.max(10, h),
      angle: angle || 0,
      color: color || NF.ANCHOR_COLORS[0],
      layer: Math.max(0, Math.floor(Number(layer) || 0))
    };
  };

  NF.createNail = function (x, y, layer) {
    return {
      id: NF.uid('n'),
      type: 'nail',
      x: x, y: y,
      r: NF.DEFAULTS.nailR,
      layer: Math.max(0, Math.floor(Number(layer) || 0))
    };
  };

  /* ---------- 四个示例关卡（竖屏 720 × 1280） ---------- */

  function addPlank(level, x, y, w, h, angle, color, layer, shape) {
    const p = NF.createPlank(x, y, w, h, color, angle * NF.DEG, layer || 0, shape || 'rect');
    level.objects.push(p);
    return p;
  }

  function addAnchor(level, x, y, w, h, color, layer) {
    const a = NF.createAnchor(x, y, w, h, color, 0, layer || 0);
    level.objects.push(a);
    return a;
  }

  function addNail(level, x, y, layer) {
    const n = NF.createNail(Math.round(x * 10) / 10, Math.round(y * 10) / 10, layer || 0);
    level.objects.push(n);
    return n;
  }

  function addNailOn(level, body, lx, ly) {
    const p = NF.localToWorld(lx, ly, body);
    return addNail(level, p.x, p.y, body.layer || 0);
  }

  NF.makeDemoProject = function () {
    const C = NF.PLANK_COLORS;      /* 木板用糖果亮色：0 晴空蓝 1 莓果粉 2 青草绿 3 番茄红 4 蜂蜜黄 5 甜橙 6 葡萄紫 7 薄荷青 */
    const A = NF.ANCHOR_COLORS;     /* 平台保持原来的岩灰色：0 深岩灰（默认）… */
    /* 关卡 1 · 第一课：展示矩形 / 三角形 / 半圆 / 圆形四种木板形状
     * （钉子只作用于所在图层，四块板互不重叠，各自固定在画布上） */
    const l1 = NF.createLevel({ name: '第一课 · 拔钉', clearY: 1180 });
    const a = addPlank(l1, 300, 330, 290, 34, 0, C[0], 0, 'rect');
    addNailOn(l1, a, -90, 0);
    addNailOn(l1, a, 90, 0);
    const b = addPlank(l1, 450, 520, 200, 130, -6, C[2], 0, 'tri');
    addNailOn(l1, b, -56, 38);
    addNailOn(l1, b, 56, 38);
    const c = addPlank(l1, 260, 720, 220, 110, 8, C[3], 0, 'semi');
    addNailOn(l1, c, -56, 22);
    addNailOn(l1, c, 56, 22);
    const d = addPlank(l1, 490, 880, 120, 120, 0, C[4], 0, 'circle');
    addNailOn(l1, d, -30, 0);
    addNailOn(l1, d, 0, 0);     /* 第 3 枚钉子：第 1 关共 9 枚钉子（3 的倍数） */
    addNailOn(l1, d, 30, 0);
    void a; void b; void c; void d;

    /* 关卡 2 · 吊桥：桥面两端钉在立柱上，桥面上压着两块短板 */
    const l2 = NF.createLevel({ name: '吊桥', clearY: 1180 });
    const postL = addAnchor(l2, 120, 540, 42, 320, A[0]);
    const postR = addAnchor(l2, 600, 540, 42, 320, A[0]);
    const bridge = addPlank(l2, 360, 660, 480, 36, 0, C[0]);       /* y 642–678 */
    addNail(l2, 120, 660);   /* 桥面 ↔ 左柱 */
    addNail(l2, 600, 660);   /* 桥面 ↔ 右柱 */
    /* 两块短板正好压在桥面上沿（底边贴齐桥面顶边 y=642，同层木板互不重叠）；
     * 钉子落在短板下沿与桥面的接缝上，同时压住短板和桥面 */
    const topA = addPlank(l2, 250, 629, 150, 26, 0, C[4]);         /* y 616–642 */
    addNail(l2, 210, 646);
    addNail(l2, 300, 646);
    const topB = addPlank(l2, 470, 629, 130, 26, 0, C[1]);         /* y 616–642 */
    addNail(l2, 420, 646);
    addNail(l2, 520, 646);
    void bridge; void topA; void topB;

    /* 关卡 3 · 悬吊工坊：三根挂板把长横板吊在横梁下面 */
    const l3 = NF.createLevel({ name: '悬吊工坊', clearY: 1180 });
    addAnchor(l3, 360, 220, 600, 36, A[0]);
    const hang1 = addPlank(l3, 150, 396, 60, 320, 0, C[0]);
    const hang2 = addPlank(l3, 360, 396, 60, 320, 0, C[1]);
    const hang3 = addPlank(l3, 570, 396, 60, 320, 0, C[0]);
    addNail(l3, 150, 237);
    addNail(l3, 360, 237);
    addNail(l3, 570, 237);
    const shelf = addPlank(l3, 360, 574, 600, 32, 0, C[2]);
    /* 横板吊在挂板底端：钉子钉在接缝处（同时压住挂板与横板） */
    addNail(l3, 150, 557);
    addNail(l3, 360, 557);
    addNail(l3, 570, 557);
    void hang1; void hang2; void hang3; void shelf;

    /* 关卡 4 · 双层栈桥：演示「钉子只作用于所在图层」
     * 第 1 层：桥面 + 立柱；第 2 层：两块加固板压在桥面上方
     * 桥面正中 (360, 650) 有一枚第 1 层的钉子，被第 2 层的加固板挡住，看不到也点不到 */
    const l4 = NF.createLevel({ name: '双层栈桥', clearY: 1180, layers: 2 });
    const postL4 = addAnchor(l4, 110, 560, 42, 300, A[0], 0);     /* y 410–710 */
    const postR4 = addAnchor(l4, 610, 560, 42, 300, A[0], 0);
    const deck4 = addPlank(l4, 360, 650, 500, 36, 0, C[0], 0);    /* x 110–610 */
    addNail(l4, 110, 650, 0);      /* 桥面 ↔ 左柱 */
    addNail(l4, 610, 650, 0);      /* 桥面 ↔ 右柱 */
    addNail(l4, 360, 650, 0);      /* 只钉住桥面：固定在画布上（被上层加固板遮挡） */
    const reinA4 = addPlank(l4, 282.5, 650, 225, 30, 0, C[4], 1); /* 第 2 层：x 170–395 */
    const reinB4 = addPlank(l4, 475, 650, 160, 30, 0, C[1], 1);   /* 第 2 层：x 395–555（与 A 在 x=395 对接，不重叠） */
    /* 每块加固板各有一枚钉子钉在板中心（单点固定 → 固定在画布上，不产生残余扭矩），
     * 接缝处再用一枚钉子把两块板连起来 */
    addNail(l4, 282.5, 650, 1);    /* 只钉住加固板 A（板中心） */
    addNail(l4, 395, 650, 1);      /* 加固板 A ↔ 加固板 B（接缝） */
    addNail(l4, 475, 650, 1);      /* 只钉住加固板 B（板中心） */
    void postL4; void postR4; void deck4; void reinA4; void reinB4;

    return {
      format: 'nailforge',
      version: 1,
      shapes: [],
      levels: [l1, l2, l3, l4]
    };
  };

  /* 旧版横屏示例（1600 × 900）指纹：用于把本地旧示例存档升级为竖屏示例 */
  const OLD_LANDSCAPE_DEMO = [
    { name: '第一课 · 拔钉', count: 9 },
    { name: '吊桥', count: 11 },
    { name: '悬吊工坊', count: 11 },
    { name: '双层栈桥', count: 10 }
  ];
  NF.isOldLandscapeDemo = function (raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.levels)) return false;
    if (Array.isArray(raw.shapes) && raw.shapes.length) return false;
    const lv = raw.levels;
    if (lv.length < 3 || lv.length > 4) return false;
    for (let i = 0; i < lv.length; i++) {
      const l = lv[i], sig = OLD_LANDSCAPE_DEMO[i];
      if (!l || typeof l !== 'object') return false;
      if (l.name !== sig.name) return false;
      if (l.width !== 1600 || l.height !== 900) return false;
      if (!Array.isArray(l.objects) || l.objects.length !== sig.count) return false;
    }
    return true;
  };

  /* 上一版竖屏示例（720 × 1280）指纹：当时「吊桥」「双层栈桥」里存在同层木板重叠，
   * 用于把旧的竖屏示例存档升级为修正后的示例（用户改过示例则不会命中） */
  NF.isOldPortraitDemo = function (raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.levels)) return false;
    if (Array.isArray(raw.shapes) && raw.shapes.length) return false;
    const lv = raw.levels;
    const names = ['第一课 · 拔钉', '吊桥', '悬吊工坊', '双层栈桥'];
    const counts = [12, 11, 11, 11];
    if (lv.length !== 4) return false;
    for (let i = 0; i < 4; i++) {
      const l = lv[i];
      if (!l || typeof l !== 'object') return false;
      if (l.name !== names[i] || l.width !== 720 || l.height !== 1280) return false;
      if (!Array.isArray(l.objects) || l.objects.length !== counts[i]) return false;
    }
    const near = (a, b) => Math.abs((Number(a) || 0) - b) < 0.01;
    const hasPlank = (l, x, y, w, h, layer) => l.objects.some(o => o && o.type === 'plank' &&
      near(o.x, x) && near(o.y, y) && near(o.w, w) && near(o.h, h) &&
      (o.layer || 0) === layer && (o.shape || 'rect') === 'rect');
    const hasNail = (l, x, y, layer) => l.objects.some(o => o && o.type === 'nail' &&
      near(o.x, x) && near(o.y, y) && (o.layer || 0) === layer);
    /* 吊桥：两块短板原先压在桥面上（y=637，与桥面重叠 8px） */
    if (!hasPlank(lv[1], 250, 637, 150, 26, 0) || !hasPlank(lv[1], 470, 637, 130, 26, 0)) return false;
    if (!hasNail(lv[1], 210, 646, 0) || !hasNail(lv[1], 300, 646, 0)) return false;
    if (!hasNail(lv[1], 420, 646, 0) || !hasNail(lv[1], 520, 646, 0)) return false;
    /* 双层栈桥：两块加固板原先在 x 385–410 互相重叠 */
    if (!hasPlank(lv[3], 290, 650, 240, 30, 1) || !hasPlank(lv[3], 470, 650, 170, 30, 1)) return false;
    if (!hasNail(lv[3], 290, 650, 1) || !hasNail(lv[3], 397, 650, 1) || !hasNail(lv[3], 470, 650, 1)) return false;
    return true;
  };

  /* 上一版示例（竖屏修正版）指纹：第 1 关只有 8 枚钉子（不是 3 的倍数）。
   * 用于把这份示例存档升级为「第 1 关 9 枚钉子」的新示例（用户改过示例则不会命中） */
  NF.isOldTripleDemo = function (raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.levels)) return false;
    if (Array.isArray(raw.shapes) && raw.shapes.length) return false;
    const lv = raw.levels;
    const names = ['第一课 · 拔钉', '吊桥', '悬吊工坊', '双层栈桥'];
    const counts = [12, 11, 11, 11];
    if (lv.length !== 4) return false;
    for (let i = 0; i < 4; i++) {
      const l = lv[i];
      if (!l || typeof l !== 'object') return false;
      if (l.name !== names[i] || l.width !== 720 || l.height !== 1280) return false;
      if (!Array.isArray(l.objects) || l.objects.length !== counts[i]) return false;
      if (l.nailScale !== undefined) return false;
    }
    const near = (a, b) => Math.abs((Number(a) || 0) - b) < 0.01;
    const hasNail = (l, x, y, layer) => l.objects.some(o => o && o.type === 'nail' &&
      near(o.x, x) && near(o.y, y) && (o.layer || 0) === layer);
    const hasPlank = (l, x, y, w, h) => l.objects.some(o => o && o.type === 'plank' &&
      near(o.x, x) && near(o.y, y) && near(o.w, w) && near(o.h, h));
    /* 第 1 关：圆形木板只有左右两枚钉子，圆心没有钉子 */
    if (!hasPlank(lv[0], 490, 880, 120, 120)) return false;
    if (!hasNail(lv[0], 460, 880, 0) || !hasNail(lv[0], 520, 880, 0)) return false;
    if (hasNail(lv[0], 490, 880, 0)) return false;
    return true;
  };

  /* ---------- 导入数据规整 ---------- */

  function normColor(v, fallback, palette) {
    if (NF.isHexColor(v)) return v.toUpperCase();
    if (palette) {
      const found = palette.find(c => String(c).toLowerCase() === String(v).toLowerCase());
      if (found) return found;
    }
    return fallback;
  }

  /* 试玩木板配色：任意合法 HEX 颜色（#RGB 自动补全为 #RRGGBB 并转大写），去重并保留原有顺序，
   * 最多 NF.PLANK_PALETTE_MAX（12）种；缺省 / 没有有效颜色时 = 默认 8 个糖果色
   * （旧存档没有这个字段、或只存了 8 色子集，读入后都按这里自动整理） */
  function normPlankPalette(v) {
    const full = NF.PLANK_COLORS;
    if (!Array.isArray(v) || !v.length) return full.slice();
    const out = [];
    for (let i = 0; i < v.length && out.length < NF.PLANK_PALETTE_MAX; i++) {
      let s = String(v[i] || '').trim().replace(/^#/, '');
      if (/^[0-9a-f]{3}$/i.test(s)) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
      if (!/^[0-9a-f]{6}$/i.test(s)) continue;
      const hex = '#' + s.toUpperCase();
      if (out.indexOf(hex) < 0) out.push(hex);
    }
    return out.length ? out : full.slice();
  }
  NF.normalizePlankPalette = normPlankPalette;

  NF.normalizeLevel = function (raw, index) {
    if (!raw || typeof raw !== 'object') return null;
    const d = NF.DEFAULTS;
    const width = Math.round(NF.num(raw.width, d.width, 360, 4000));
    const height = Math.round(NF.num(raw.height, d.height, 360, 4000));
    const declaredLayers = NF.clamp(Math.round(NF.num(raw.layers, d.layers || 1, 1, NF.MAX_LAYERS)), 1, NF.MAX_LAYERS);

    const level = {
      id: (typeof raw.id === 'string' && raw.id.trim()) ? raw.id.trim() : NF.uid('lv'),
      name: String(raw.name || ('关卡 ' + (index + 1))).slice(0, 40) || '关卡',
      width: width,
      height: height,
      layers: declaredLayers,
      gravity: NF.round(NF.num(raw.gravity, d.gravity, 0.3, 3), 1),
      winMode: raw.winMode === 'nails' ? 'nails' : 'drop',
      clearY: Math.round(NF.num(raw.clearY, height - 100, 0, height)),
      grid: Math.round(NF.num(raw.grid, d.grid, 4, 80)),
      snap: raw.snap !== false,
      nailScale: NF.round(NF.num(raw.nailScale, d.nailScale || 1, NF.NAIL_SCALE_MIN, NF.NAIL_SCALE_MAX), 2),
      plankPalette: normPlankPalette(raw.plankPalette),
      collector: NF.normalizeCollector(raw.collector),
      objects: []
    };

    const usedIds = new Set();
    let maxLayer = 0;
    const list = Array.isArray(raw.objects) ? raw.objects : [];
    for (const o of list) {
      if (!o || typeof o !== 'object') continue;
      const type = o.type;
      let id = (typeof o.id === 'string' && o.id.trim()) ? o.id.trim() : NF.uid('o');
      if (usedIds.has(id)) id = NF.uid('o');
      usedIds.add(id);

      const layer = NF.clamp(Math.round(NF.num(o.layer, 0, 0, NF.MAX_LAYERS - 1)), 0, NF.MAX_LAYERS - 1);
      if (layer > maxLayer) maxLayer = layer;

      if (type === 'plank' || type === 'anchor') {
        const isPlank = type === 'plank';
        const palette = isPlank ? NF.PLANK_COLORS : NF.ANCHOR_COLORS;
        const item = {
          id: id,
          type: type,
          x: NF.round(NF.num(o.x, width / 2, -5000, 5000), 1),
          y: NF.round(NF.num(o.y, height / 2, -5000, 5000), 1),
          w: NF.round(NF.num(o.w, 200, 10, 6000), 1),
          h: NF.round(NF.num(o.h, 32, 10, 6000), 1),
          angle: NF.round(NF.num(o.angle, 0, -Math.PI, Math.PI), 4),
          /* 木板：旧木色色板按位置升级为糖果色；平台：v1.3 的蜜糖棕还原为岩灰；其它自定义颜色原样保留 */
          color: isPlank
            ? upgradePlankColor(normColor(o.color, palette[0], palette))
            : upgradeAnchorColor(normColor(o.color, palette[0], palette)),
          layer: layer
        };
        if (isPlank) {
          let shape = typeof o.shape === 'string' ? o.shape : 'rect';
          if (shape !== 'poly' && !NF.SHAPE_DEFS[shape]) shape = 'rect';
          if (shape === 'poly') {
            const pts = NF.normShapePts(o.pts);
            if (pts) { item.shape = 'poly'; item.pts = pts; }
            else item.shape = 'rect';
          } else {
            item.shape = shape;
          }
        }
        level.objects.push(item);
      } else if (type === 'nail') {
        level.objects.push({
          id: id,
          type: 'nail',
          x: NF.round(NF.num(o.x, width / 2, -5000, 5000), 1),
          y: NF.round(NF.num(o.y, height / 2, -5000, 5000), 1),
          r: NF.round(NF.num(o.r, d.nailR, 4, 30), 1),
          layer: layer
        });
      }
    }
    /* 对象用到了更高的层时，自动补足层数 */
    level.layers = Math.min(NF.MAX_LAYERS, Math.max(declaredLayers, maxLayer + 1));
    for (const o of level.objects) {
      if (o.layer > level.layers - 1) o.layer = level.layers - 1;
    }
    return level;
  };

  /* ---------- 采集器控制器：阶段划分与选色（编辑器与试玩共用） ---------- */

  /* 阶段列表：有钉子的图层按游玩顺序排列（最上层最先拆 = 阶段 1）
   * 返回 [{ stage, layer, nails }]，nails 为该层的钉子数组 */
  NF.collectorStages = function (level) {
    const byLayer = {};
    const objs = (level && level.objects) || [];
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (!o || o.type !== 'nail') continue;
      const L = o.layer || 0;
      if (!byLayer[L]) byLayer[L] = [];
      byLayer[L].push(o);
    }
    return Object.keys(byLayer).map(Number).sort(function (a, b) { return b - a; }).map(function (L, i) {
      return { stage: i + 1, layer: L, nails: byLayer[L] };
    });
  };

  /* 阶段对应的规则：第一条覆盖该阶段的规则生效（靠前的优先），没有则返回 null（纯随机） */
  NF.collectorRuleFor = function (level, stage) {
    const rules = (level && level.collector && Array.isArray(level.collector.rules)) ? level.collector.rules : [];
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      if (r && stage >= r.from && stage <= r.to) return r;
    }
    return null;
  };

  /* 某个阶段最多能出现多少种颜色（1～7）：
   * limits 里每条 { upto, colors } 表示「前 upto 个阶段一共最多 colors 种颜色」；
   * 同时覆盖该阶段的多条限制取最严的一条，没有限制时为 7（全部颜色可用）。 */
  NF.collectorColorLimitFor = function (level, stage) {
    let limit = NF.NAIL_COLORS.length;
    const limits = (level && level.collector && Array.isArray(level.collector.limits)) ? level.collector.limits : [];
    for (let i = 0; i < limits.length; i++) {
      const l = limits[i];
      if (!l) continue;
      if (stage <= l.upto && l.colors < limit) limit = l.colors;
    }
    return limit;
  };

  /* 开局就能点到的钉子：钉帽（圆盘，半径 = 实际生效半径）完全露出来——所在图层上方（层号更大的图层）
   * 没有任何木板 / 平台 / 钉子盖住它的一部分。只要被盖住一点就点不到，完全露出来才能点。
   * 开局时木板都在原位，这里直接用关卡数据里的静态几何判断（与试玩 findNailAt 的遮挡规则一致：
   * 更高层的木板/平台/钉子挡住下面图层的钉子；同层钉子总画在木板之上，不算遮挡）。 */
  NF.nailCoveredAtStart = function (level, nail) {
    if (!nail) return true;
    const L = nail.layer || 0;
    const r = NF.nailRadius(nail, level);
    const objs = (level && level.objects) || [];
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (!o || o === nail || (o.layer || 0) <= L) continue;
      if (o.type === 'plank') {
        if (NF.circleOverlapsPlank(nail.x, nail.y, r, o)) return true;
      } else if (o.type === 'anchor') {
        if (NF.circleOverlapsRect(nail.x, nail.y, r, o)) return true;
      } else if (o.type === 'nail') {
        const rr = r + NF.nailRadius(o, level);
        const dx = nail.x - o.x, dy = nail.y - o.y;
        if (dx * dx + dy * dy < rr * rr - 1e-6) return true;
      }
    }
    return false;
  };
  NF.nailClickableAtStart = function (level, nail) {
    if (!nail) return false;
    return !NF.nailCoveredAtStart(level, nail);
  };

  /* 某个阶段（{ nails }）里开局可点击的钉子 */
  NF.stageClickableNails = function (level, nails) {
    const out = [];
    const list = nails || [];
    for (let i = 0; i < list.length; i++) {
      if (NF.nailClickableAtStart(level, list[i])) out.push(list[i]);
    }
    return out;
  };

  NF.layerLabel = function (level, layer) {
    const n = Math.max(1, (level && level.layers) || 1);
    return '第 ' + (layer + 1) + ' 层' +
      (n > 1 && layer === n - 1 ? ' · 顶层' : (n > 1 && layer === 0 ? ' · 底层' : ''));
  };

  /* 阶段 1「保底」时主色分到的枚数（n = 阶段 1 开局可点击的钉子数）。
   * 每种颜色的钉子总数必须是 3 的倍数，所以主色也按 3 枚一组来分：
   * n ≥ 6 → 3×⌊n/3⌋ 枚（6、9、12…）：至少 6 枚 = 两只采集器 × 3 槽，能直接消掉两只采集器；
   *         n ≥ 9 时满足「>6 枚」保底；余下的 0～2 枚可点击钉子留给其它颜色（由后续阶段的钉子凑成整组）。
   * n < 6 → 全部 n 枚都是主色（主色不足 6 枚时由后续阶段/被遮挡的钉子补成 3 的倍数，编辑器会提示加钉子）。 */
  NF.collectorStage1Split = function (n) {
    if (!(n > 0)) return 0;
    if (n >= NF.COLLECTOR_CLEAR_TWO_MIN) return Math.floor(n / 3) * 3;
    return n;
  };

  /* 最多钉子选色：counts = { 颜色: 剩余枚数 }
   * 有 >6 枚的颜色时必定在其中取最多的，否则取全部颜色里最多的（并列取 NF.NAIL_COLORS 中靠前者） */
  NF.pickMaxNailColor = function (counts) {
    counts = counts || {};
    const colors = NF.NAIL_COLORS;
    let best = null;
    for (let i = 0; i < colors.length; i++) {
      const n = counts[colors[i]] || 0;
      if (n > 6 && (!best || n > best.count)) best = { color: colors[i], count: n, over6: true };
    }
    if (best) return best;
    for (let i = 0; i < colors.length; i++) {
      const n = counts[colors[i]] || 0;
      if (n > 0 && (!best || n > best.count)) best = { color: colors[i], count: n, over6: false };
    }
    return best;
  };

  /* 按数量加权选色：各颜色被选中的概率 ∝ 剩余枚数
   * excludeColor 让两只采集器尽量不同色——排除后没有可用颜色（本阶段只剩这一种颜色）时允许同色。
   * r 为 [0,1) 的随机数（测试可传固定值）。没有任何钉子时返回 null。 */
  NF.pickWeightedNailColor = function (counts, excludeColor, r) {
    counts = counts || {};
    const colors = NF.NAIL_COLORS;
    let pool = [];
    for (let i = 0; i < colors.length; i++) {
      if ((counts[colors[i]] || 0) > 0 && colors[i] !== excludeColor) pool.push(colors[i]);
    }
    if (!pool.length) {
      for (let i = 0; i < colors.length; i++) if ((counts[colors[i]] || 0) > 0) pool.push(colors[i]);
    }
    if (!pool.length) return null;
    let total = 0;
    for (let i = 0; i < pool.length; i++) total += counts[pool[i]];
    const rnd = (typeof r === 'number' && isFinite(r)) ? Math.min(0.999999999, Math.max(0, r)) : Math.random();
    let acc = rnd * total;
    for (let i = 0; i < pool.length; i++) {
      acc -= counts[pool[i]];
      if (acc < 0) return pool[i];
    }
    return pool[pool.length - 1];
  };

  NF.normalizeProject = function (raw) {
    let levelsRaw = null;
    let shapesRaw = null;
    let activeLevelId = null;

    if (Array.isArray(raw)) {
      levelsRaw = raw;
    } else if (raw && typeof raw === 'object') {
      shapesRaw = raw.shapes;
      if (Array.isArray(raw.levels)) {
        levelsRaw = raw.levels;
        if (typeof raw.activeLevelId === 'string') activeLevelId = raw.activeLevelId;
      } else if (Array.isArray(raw.objects)) {
        levelsRaw = [raw];
        activeLevelId = raw.id || null;
      }
    }
    if (!levelsRaw || !levelsRaw.length) throw new Error('没有找到关卡数据');

    const levels = [];
    levelsRaw.forEach((r, i) => {
      const lv = NF.normalizeLevel(r, i);
      if (lv) levels.push(lv);
    });
    if (!levels.length) throw new Error('关卡数据无效');

    let levelIndex = 0;
    if (activeLevelId) {
      const i = levels.findIndex(l => l.id === activeLevelId);
      if (i >= 0) levelIndex = i;
    }
    return {
      project: { format: 'nailforge', version: 1, shapes: NF.normalizeShapeLib(shapesRaw), levels: levels },
      levelIndex: levelIndex
    };
  };

  /* ---------- 本地存储 ---------- */

  NF.loadProject = function () {
    try {
      const txt = localStorage.getItem(PROJECT_KEY);
      if (!txt) return null;
      const raw = JSON.parse(txt);
      const result = NF.normalizeProject(raw);
      let levelIndex = 0;
      if (raw.activeLevelId) {
        const i = result.project.levels.findIndex(l => l.id === raw.activeLevelId);
        if (i >= 0) levelIndex = i;
      } else {
        levelIndex = result.levelIndex;
      }
      /* 旧版横屏（1600×900）示例存档 → 首次打开时升级为竖屏示例；
       * 旧版竖屏示例（含同层木板重叠）→ 升级为修正后的竖屏示例 */
      const legacyDemo = NF.isOldLandscapeDemo(raw);
      const legacyPortraitDemo = !legacyDemo && NF.isOldPortraitDemo(raw);
      const legacyTripleDemo = !legacyDemo && !legacyPortraitDemo && NF.isOldTripleDemo(raw);
      return {
        project: result.project,
        levelIndex: levelIndex,
        legacyDemo: legacyDemo,
        legacyPortraitDemo: legacyPortraitDemo,
        legacyTripleDemo: legacyTripleDemo
      };
    } catch (e) {
      console.warn('[拆钉工坊] 读取本地关卡失败', e);
      return null;
    }
  };

  NF.saveProject = function (project, activeLevelId) {
    try {
      const raw = {
        format: 'nailforge',
        version: 1,
        activeLevelId: activeLevelId || null,
        shapes: Array.isArray(project.shapes) ? project.shapes : [],
        levels: project.levels
      };
      localStorage.setItem(PROJECT_KEY, JSON.stringify(raw));
      return true;
    } catch (e) {
      console.warn('[拆钉工坊] 保存失败', e);
      return false;
    }
  };

  NF.clearProject = function () {
    try { localStorage.removeItem(PROJECT_KEY); } catch (e) { /* ignore */ }
  };

  NF.loadUI = function () {
    try {
      return JSON.parse(localStorage.getItem(UI_KEY) || '{}') || {};
    } catch (e) {
      return {};
    }
  };

  NF.saveUI = function (ui) {
    try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch (e) { /* ignore */ }
  };

  NF.PROJECT_KEY = PROJECT_KEY;
  NF.UI_KEY = UI_KEY;
})();
