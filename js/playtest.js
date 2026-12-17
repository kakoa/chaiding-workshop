/* 拆钉工坊 · 试玩（Matter.js 物理 + 七色钉子采集玩法） */
(function () {
  const NF = window.NF;
  const R = NF.Render;
  const M = window.Matter;

  const Play = {
    active: false,
    level: null,
    state: null,
    callbacks: null,
    view: null,
    vp: null
  };

  const FIXED_STEP = 1000 / 60;
  const EXTRA_SLOTS = 5;      /* 额外采集槽数量 */
  const COLLECTOR_SLOTS = 3;  /* 每个采集器的槽位 */
  const LAYER_WINDOW = 4;     /* 试玩时从上到下只正常显示 4 个层；第 5 层显示为灰色剪影，更下面的层隐藏 */
  const OUT_MS = 340;         /* 采集器消失动画时长 */
  const IN_MS = 260;          /* 新采集器出现动画时长 */
  const FLY_MS = 360;         /* 钉子飞入槽位的时长 */
  const STASH_IN_MS = 280;    /* 道具②把额外槽钉子移入「暂存额外槽」的动画时长（期间暂存钉子还不飞向采集器） */
  const DEFAULT_VP = { w: 960, h: 720 };

  function rand(a, b) { return a + Math.random() * (b - a); }

  /* ---------- 物理修正：同一钉子钉住的部件之间不参与碰撞 ----------
   * 初始摆放时钉子覆盖的部件往往互相压叠；若不排除碰撞，
   * 求解器会把压叠的部件弹开，肉眼上就是「钉子/木板飘走」。 */

  if (!M.Detector._nfPatched) {
    const origCanCollide = M.Detector.canCollide;
    const patched = function (filterA, filterB) {
      if (filterA && filterB) {
        /* 不同图层的刚体互不碰撞：钉子只影响所在图层，不存在跨层穿透 */
        if (filterA._nfLayer !== undefined && filterB._nfLayer !== undefined &&
            filterA._nfLayer !== filterB._nfLayer) return false;
        if (filterA._nfX && filterA._nfX.has(filterB._nfId)) return false;
        if (filterB._nfX && filterB._nfX.has(filterA._nfId)) return false;
      }
      return origCanCollide(filterA, filterB);
    };
    patched._nfPatched = true;
    M.Detector.canCollide = patched;
  }

  /* 每个刚体使用独立的 collisionFilter 对象，并挂上 _nfId / _nfX(不碰撞集合) / _nfLayer(所在图层)
   * 说明：复合刚体（凹多边形木板）的层与互斥集合都挂在父级 filter 上——Matter 的碰撞检测
   * 只对父级做 canCollide 判断，再逐个 part 求交。 */
  function tagBody(body, layer) {
    body.collisionFilter = {
      category: 1,
      mask: 0xFFFFFFFF,
      group: 0,
      _nfId: body.id,
      _nfX: new Set(),
      _nfLayer: layer | 0
    };
    return body;
  }

  function refreshExclusions(state) {
    const bodies = state.planks.map(p => p.body).concat(state.anchors.map(a => a.body));
    for (const b of bodies) {
      const f = b.collisionFilter;
      if (f && f._nfX) f._nfX.clear();
    }
    for (const ns of state.nails) {
      if (ns.removed) continue;
      const list = ns.coverBodies;
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const fa = list[i].collisionFilter, fb = list[j].collisionFilter;
          if (!fa || !fb || !fa._nfX || !fb._nfX) continue;
          fa._nfX.add(fb._nfId);
          fb._nfX.add(fa._nfId);
        }
      }
    }
  }

  /* ---------- 颜色与采集规则 ---------- */

  /* 7 种颜色的随机排列：颜色数量限制用它的前缀当「颜色池」，阶段越靠后池子越大（嵌套子集） */
  function makeColorOrder() {
    const order = NF.NAIL_COLORS.slice();
    for (let i = order.length - 1; i > 0; i--) {
      const j = (Math.random() * (i + 1)) | 0;
      const t = order[i]; order[i] = order[j]; order[j] = t;
    }
    return order;
  }
  /* 阶段 stage 可用的颜色池：colorOrder 的前 k 种，k = 该阶段的颜色数量上限（未限制时为全部 7 种） */
  function poolFor(s, stage) {
    const k = NF.collectorColorLimitFor(Play.level, stage);
    const order = (s && s.colorOrder) || NF.NAIL_COLORS;
    if (k >= order.length) return order;
    return order.slice(0, Math.max(1, k));
  }
  function pickFromPool(pool, exclude) {
    const ex = Array.isArray(exclude) ? exclude : (exclude ? [exclude] : []);
    let list = ex.length ? pool.filter(function (c) { return ex.indexOf(c) < 0; }) : pool;
    if (!list.length) list = pool;   /* 排除后没颜色了（颜色池里只有被排除的颜色）：允许同色 */
    return list[(Math.random() * list.length) | 0];
  }
  /* 采集器刷新时的纯随机兜底（与未加控制器前一致）：优先避开自己的旧颜色和另一只采集器的颜色；
   * 颜色池不够用时依次放宽：只避开另一只 → 只避开自己 → 池内任意 */
  function fallbackRandomColor(pool, ownColor, otherColor) {
    let list = pool.filter(function (c) { return c !== ownColor && c !== otherColor; });
    if (!list.length) list = pool.filter(function (c) { return c !== otherColor; });
    if (!list.length) list = pool.filter(function (c) { return c !== ownColor; });
    if (!list.length) list = pool;
    return list[(Math.random() * list.length) | 0];
  }
  function makeCollector(color) {
    return { color: color, slots: [], phase: 'idle', animT: 0, popT: 0, bornSeq: 0 };
  }
  /* 采集器「出生序号」：同色两只采集器容量相同时，优先填更早出现的那只（先到先消） */
  let bornSeqCounter = 0;
  function nextBornSeq() { bornSeqCounter += 1; return bornSeqCounter; }

  /* ---------- 采集器颜色控制器 ----------
   * 规则配置在 level.collector.rules（见 data.js 的 NF.normalizeCollector）。
   * 「阶段」按游玩顺序编号：有钉子的图层里最上层（最先拆）是阶段 1，往下依次是阶段 2、3…
   * 每次生成采集器颜色时统计当前阶段各色钉子的剩余数量，按当前阶段的规则与概率选色：
   *   max    最多钉子：取数量最多的颜色（有 >6 枚的颜色时必定优先）；两只采集器可同色；
   *   weight 按数量加权：选中概率 ∝ 剩余枚数；两只采集器尽量不同色；
   * 没有规则、概率未命中或当前阶段已无钉子时，退回原来的纯随机逻辑。 */

  function ctlRules() {
    const lv = Play.level;
    return (lv && lv.collector && Array.isArray(lv.collector.rules)) ? lv.collector.rules : [];
  }
  function colorName(hex) {
    const i = NF.NAIL_COLORS.indexOf(hex);
    return i >= 0 ? NF.NAIL_COLOR_NAMES[i] + '色' : '?';
  }
  function ruleHit(rule) {
    return Math.random() * 100 < rule.prob;
  }
  /* 阶段列表：有钉子的图层，按游玩顺序（层号从大到小） */
  function ctlStages(level) {
    const seen = {};
    const objs = (level && level.objects) || [];
    for (let i = 0; i < objs.length; i++) {
      if (objs[i] && objs[i].type === 'nail') seen[objs[i].layer || 0] = true;
    }
    return Object.keys(seen).map(Number).sort(function (a, b) { return b - a; });
  }
  /* 当前阶段：阶段列表里最靠前且还有未拔钉子的那一层；全部拔完返回 null */
  function activeStage(s) {
    if (!s || !s.stages) return null;
    for (let i = 0; i < s.stages.length; i++) {
      const L = s.stages[i];
      for (let k = 0; k < s.nails.length; k++) {
        const ns = s.nails[k];
        if (!ns.removed && (ns.data.layer || 0) === L) return { stage: i + 1, layer: L };
      }
    }
    return null;
  }
  /* 当前阶段各色剩余钉子数量：{ 颜色: 枚数 } */
  function stageColorCounts(s, layer) {
    const counts = {};
    for (let k = 0; k < s.nails.length; k++) {
      const ns = s.nails[k];
      if (ns.removed || (ns.data.layer || 0) !== layer) continue;
      counts[ns.color] = (counts[ns.color] || 0) + 1;
    }
    return counts;
  }
  function countsBrief(counts) {
    const parts = [];
    for (let i = 0; i < NF.NAIL_COLORS.length; i++) {
      const c = NF.NAIL_COLORS[i];
      if (counts[c]) parts.push(colorName(c) + ' ' + counts[c]);
    }
    return parts.join(' · ');
  }

  /* ---------- 钉子分色：每色 3 枚一组 ----------
   * 目标：所有钉子的颜色都按「3 枚一组」分配——每种颜色的钉子总数是 3 的倍数，总钉子数也是 3 的倍数。
   * 这样最后剩下的钉子去采集器时，必定刚好填满最后一只采集器（3 槽），然后收尾过关。
   * 做法（stream 分配）：把要分色的钉子按阶段从前往后排好（颜色池随阶段只会扩张，前面的池 ⊆ 后面的池），
   * 依次处理：当前有一个「没凑满 3 枚的颜色」就继续用它，凑满 3 枚就关掉；否则从该钉子所在阶段的颜色池里
   * 随机开一个新颜色。因为已开的颜色一定属于后续阶段的颜色池，所以只要总数是 3 的倍数就一定能全部凑成整组；
   * 每个阶段内再把分到的颜色打乱，避免相邻 3 枚看起来总是同色。 */
  function shuffleArr(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = (Math.random() * (i + 1)) | 0;
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }
  function stageOfNail(s, ns) {
    return (s.stageOfLayer && s.stageOfLayer[ns.data.layer || 0]) || 1;
  }

  /* 把 stream（按阶段升序）里的钉子按 3 枚一组分色；同阶段内打乱颜色（池子只由阶段决定，阶段内互换都合法）。
   * prefer（可选）：优先拿来开新一组的颜色列表（例如采集器当前的纯色空槽颜色），每用掉一个就从列表里移除 */
  function tripleColorStream(s, stream, prefer) {
    if (!stream.length) return;
    let open = null, openCnt = 0;
    const segs = [];
    let curStage = -1, seg = null;
    for (let i = 0; i < stream.length; i++) {
      const ns = stream[i];
      let c;
      if (open) {
        c = open;
        openCnt += 1;
        if (openCnt >= 3) { open = null; openCnt = 0; }
      } else {
        c = null;
        if (prefer && prefer.length) {
          const pool = poolFor(s, ns.stage);
          for (let pi = 0; pi < prefer.length; pi++) {
            if (pool.indexOf(prefer[pi]) >= 0) { c = prefer[pi]; prefer.splice(pi, 1); break; }
          }
        }
        if (!c) c = pickFromPool(poolFor(s, ns.stage), null);
        open = c; openCnt = 1;
      }
      ns.color = c;
      if (ns.stage !== curStage) {
        curStage = ns.stage;
        seg = { nails: [], colors: [] };
        segs.push(seg);
      }
      seg.nails.push(ns);
      seg.colors.push(c);
    }
    for (let k = 0; k < segs.length; k++) {
      const sg = segs[k];
      shuffleArr(sg.colors);
      for (let i = 0; i < sg.nails.length; i++) sg.nails[i].color = sg.colors[i];
    }
  }

  function nailsByStage(s) {
    const byStage = {};
    for (let i = 1; i <= s.stages.length; i++) byStage[i] = [];
    for (let k = 0; k < s.nails.length; k++) {
      const ns = s.nails[k];
      ns.color = null;                 /* 先清成「未定色」，后面都用 === null 判断是否已分配 */
      ns.stage = stageOfNail(s, ns);
      if (!byStage[ns.stage]) byStage[ns.stage] = [];
      byStage[ns.stage].push(ns);
    }
    return byStage;
  }
  function streamFromStageLists(byStage) {
    const out = [];
    for (let st = 1; st <= Object.keys(byStage).length; st++) {
      const list = byStage[st];
      if (list) for (let i = 0; i < list.length; i++) out.push(list[i]);
    }
    return out;
  }

  /* 给所有钉子分配试玩颜色（每色 3 枚一组）：
   * - 阶段 1 的规则是「最多钉子」时：从阶段 1 的颜色池里定一个主色；
   *   把开局可点击（钉帽完全露出、不被更高层木板/平台/钉子遮挡）的阶段 1 钉子随机挑出
   *   k = collectorStage1Split(可点击数) 枚分成主色（k 是 3 的倍数，≥6 枚时能直接消掉两只同色采集器）；
   *   被遮挡的阶段 1 钉子也分成主色（不计入「可点击」数，但保证主色是阶段 1 最多的颜色）。
   *   主色还差 0～2 枚才能凑成 3 的倍数时，优先从最高阶段的钉子往前借（不影响阶段 1 的可点击保底）。
   * - 其余钉子（阶段 1 剩余可点击钉子 + 阶段 2…S 的钉子）按阶段从前往后用 stream 方式凑成 3 枚一组。 */
  function assignNailColors(s) {
    const byStage = nailsByStage(s);
    const topLayer = s.stages.length ? s.stages[0] : -1;
    const rule1 = topLayer >= 0 ? NF.collectorRuleFor(Play.level, 1) : null;
    const maxActive = !!(rule1 && rule1.mode === 'max' && rule1.prob > 0 && topLayer >= 0);
    let free = null, blocked = null, want = 0, dom = null;
    if (maxActive) {
      const pool1 = poolFor(s, 1);
      free = [];
      blocked = [];
      const top = byStage[1] || [];
      for (let k = 0; k < top.length; k++) {
        const ns = top[k];
        if (NF.nailClickableAtStart(Play.level, ns.data)) free.push(ns);
        else blocked.push(ns);
      }
      if (free.length) {
        dom = pickFromPool(pool1, null);
        want = NF.collectorStage1Split(free.length);
        shuffleArr(free);
      } else {
        free = null; blocked = null;
      }
    }
    if (!dom) {
      tripleColorStream(s, streamFromStageLists(byStage));
      return;
    }
    /* 主色：可点击里随机挑 want 枚 + 全部被遮挡的阶段 1 钉子 */
    for (let i = 0; i < free.length; i++) free[i].color = i < want ? dom : null;
    for (let i = 0; i < blocked.length; i++) blocked[i].color = dom;
    let domCount = want + blocked.length;
    let rem1 = free.slice(want);              /* 尚未定色的阶段 1 可点击钉子（n≥6 时只有 0～2 枚） */
    /* 把主色补成 3 的倍数：从最高阶段往前借，优先不动阶段 1 的可点击钉子 */
    let need = (3 - (domCount % 3)) % 3;
    for (let st = s.stages.length; st >= 2 && need > 0; st--) {
      const list = byStage[st] || [];
      if (!list.length) continue;
      shuffleArr(list);
      const take = Math.min(need, list.length);
      for (let i = 0; i < take; i++) { list[i].color = dom; domCount += 1; }
      byStage[st] = list.slice(take);
      need -= take;
    }
    if (need > 0 && rem1.length) {
      /* 总钉子数不是 3 的倍数（或后面没有钉子可借）的兜底：尽量让主色成组 */
      const rest = [];
      for (let i = 0; i < rem1.length; i++) {
        if (need > 0 && rem1[i].color === null) { rem1[i].color = dom; domCount += 1; need -= 1; }
        else rest.push(rem1[i]);
      }
      rem1 = rest;
    }
    /* 其余钉子：阶段 1 剩余可点击钉子 → 阶段 2…S（已借走/已定色的跳过） */
    const stream = [];
    for (let i = 0; i < rem1.length; i++) if (rem1[i].color === null) stream.push(rem1[i]);
    for (let st = 2; st < s.stages.length + 1; st++) {
      const list = byStage[st] || [];
      for (let i = 0; i < list.length; i++) if (list[i].color === null) stream.push(list[i]);
    }
    tripleColorStream(s, stream);
  }


  /* 从颜色池里挑一个「指定统计里还有剩余钉子」的颜色（没有可用的就退回整个颜色池），再按 exclude 避开 */
  function pickPresentFromPool(pool, counts, exclude) {
    let list = pool.filter(function (c) { return counts && counts[c] > 0; });
    if (!list.length) list = pool;
    return pickFromPool(list, exclude);
  }

  /* 场上还没被收掉的各色钉子数：棋盘 + 采集器槽（已集满正在消失的不算）+ 额外槽 + 暂存额外槽 + 飞行中 + 暂存 */
  function remainingColorCounts(s) {
    const counts = {};
    const add = function (color, n) { if (color) counts[color] = (counts[color] || 0) + (n || 1); };
    for (const ns of s.nails) if (!ns.removed) add(ns.color, 1);
    for (const c of s.collectors) {
      if (c.phase === 'out') continue;
      for (const t of c.slots) add(t.color, 1);
    }
    for (const t of s.extras) if (t) add(t.color, 1);
    if (s.stash) for (const t of s.stash.nails) add(t.color, 1);
    for (const f of s.flights) add(f.color, 1);
    for (const t of s.pending) add(t.color, 1);
    return counts;
  }

  /* 开局生成两只采集器的颜色（按当前阶段规则与各色钉子数量；
   * 纯随机时也只从「当前阶段还有钉子」的颜色里选，避免开局就刷出本关不存在的颜色） */
  function initCollectors(s) {
    const act = activeStage(s);
    const rule = act ? NF.collectorRuleFor(Play.level, act.stage) : null;
    const pool = act ? poolFor(s, act.stage) : NF.NAIL_COLORS;
    const counts = act ? stageColorCounts(s, act.layer) : null;
    let c0 = '', c1 = '';
    if (act && rule && ruleHit(rule)) {
      if (rule.mode === 'max') {
        /* 两只采集器都用最多的颜色（可同色） */
        const pick = NF.pickMaxNailColor(counts);
        if (pick) { c0 = pick.color; c1 = pick.color; }
      } else if (rule.mode === 'weight') {
        c0 = NF.pickWeightedNailColor(counts, null) || '';
        c1 = NF.pickWeightedNailColor(counts, c0 || null) || '';
      }
    }
    if (!c0) c0 = pickPresentFromPool(pool, counts, null);
    if (!c1) c1 = pickPresentFromPool(pool, counts, [c0]);
    s.collectors[0].color = c0;
    s.collectors[1].color = c1;
  }

  /* 某个采集器刷新时的新颜色：重新统计当前阶段各色剩余钉子，再按规则与概率选色 */
  function nextCollectorColor(s, ci) {
    const c = s.collectors[ci];
    const other = s.collectors[ci === 0 ? 1 : 0];
    const otherColor = other ? other.color : null;
    const act = activeStage(s);
    const rule = act ? NF.collectorRuleFor(Play.level, act.stage) : null;
    if (act && rule && ruleHit(rule)) {
      const counts = stageColorCounts(s, act.layer);
      if (rule.mode === 'max') {
        const pick = NF.pickMaxNailColor(counts);
        if (pick) return pick.color;
      } else if (rule.mode === 'weight') {
        const col = NF.pickWeightedNailColor(counts, otherColor);
        if (col) return col;
      }
    }
    /* 纯随机兜底（与未加控制器前一致）：避开自己的旧颜色和另一只采集器的颜色；
     * 有颜色数量限制时只在当前阶段的颜色池里选；
     * 而且只在「场上还有剩余钉子」的颜色里选——每种颜色的总数都是 3 的倍数，
     * 只要采集器一直刷出还有钉子的颜色，就一定能一路消到最后一枚钉子刚好填满最后一只采集器 */
    const pool = act ? poolFor(s, act.stage) : NF.NAIL_COLORS;
    const rem = remainingColorCounts(s);
    const avail = pool.filter(function (c) { return (rem[c] || 0) > 0; });
    if (avail.length) return fallbackRandomColor(avail, c.color, otherColor);
    return fallbackRandomColor(pool, c.color, otherColor);
  }

  function inboundTo(s, ci) {
    let n = 0;
    for (const f of s.flights) if (f.kind === 'collector' && f.ci === ci) n++;
    return n;
  }
  function collectorCapacity(s, ci) {
    const c = s.collectors[ci];
    if (!c || c.phase === 'out') return 0;
    return Math.max(0, COLLECTOR_SLOTS - c.slots.length - inboundTo(s, ci));
  }
  /* 同色钉子飞向哪只采集器：优先「最接近集满」的那只有空位的同色采集器（先到先消）；
   * 容量相同时优先更早出现的那只（出生序号更小）。
   * 两只采集器颜色不同时，一种颜色只会匹配一只，和以前完全一样；
   * 两只同色时（「最多钉子」规则常见），钉子会先填满一只再填下一只：
   * 3 枚同色钉子先消掉一只，再来 3 枚消掉另一只——6 枚同色钉子必定消掉两只同色采集器，
   * 不受点击快慢和第一只刷新成什么颜色的影响。 */
  function findCollectorFor(s, color) {
    let best = -1;
    let bestCap = Infinity;
    let bestSeq = Infinity;
    for (let ci = 0; ci < s.collectors.length; ci++) {
      const c = s.collectors[ci];
      if (c.color !== color) continue;
      const cap = collectorCapacity(s, ci);
      if (cap <= 0) continue;
      const seq = c.bornSeq || 0;
      if (cap < bestCap || (cap === bestCap && seq < bestSeq)) {
        bestCap = cap; bestSeq = seq; best = ci;
      }
    }
    return best;
  }
  /* 已经飞向某个额外槽、但还没落位的钉子数量（避免两枚钉子同时预订同一个空槽） */
  function inboundExtra(s, ei) {
    let n = 0;
    for (const f of s.flights) if (f.kind === 'extra' && f.ei === ei) n++;
    return n;
  }
  function firstEmptyExtra(s) {
    for (let i = 0; i < s.extras.length; i++) {
      if (!s.extras[i] && !inboundExtra(s, i)) return i;
    }
    return -1;
  }
  /* 这枚颜色的钉子现在有没有去处：同色采集器有空位，或额外采集槽有空位 */
  function canPlaceToken(s, color) {
    return findCollectorFor(s, color) >= 0 || firstEmptyExtra(s) >= 0;
  }

  function startFlight(s, opts) {
    const f = {
      color: opts.color,
      kind: opts.kind,
      ci: opts.ci,
      slot: opts.slot,
      ei: opts.ei,
      x0: opts.x0,
      y0: opts.y0,
      t: 0,
      dur: opts.dur || FLY_MS,
      x1: opts.x0,
      y1: opts.y0,
      arc: 40
    };
    const p = flightTarget(s, f);
    f.x1 = p.x; f.y1 = p.y;
    const dist = Math.hypot(f.x1 - f.x0, f.y1 - f.y0);
    f.arc = Math.min(130, 26 + dist * 0.12);
    s.flights.push(f);
    return f;
  }

  /* 手动拔钉：同色 → 采集器；异色 → 额外采集槽；都放不下返回 null */
  function routeManualToken(s, color, x0, y0) {
    const ci = findCollectorFor(s, color);
    if (ci >= 0) {
      const slot = s.collectors[ci].slots.length + inboundTo(s, ci);
      startFlight(s, { color: color, x0: x0, y0: y0, kind: 'collector', ci: ci, slot: slot });
      return 'collector';
    }
    const ei = firstEmptyExtra(s);
    if (ei >= 0) {
      startFlight(s, { color: color, x0: x0, y0: y0, kind: 'extra', ei: ei });
      return 'extra';
    }
    return null;
  }

  function pushPending(s, color, x, y) {
    s.pending.push({ color: color, x: x, y: y });
  }

  /* 暂存的钉子（暂无去处）：一旦出现空位就依次飞入 */
  function flushPending(s) {
    if (!s.pending.length) return;
    let progress = true;
    while (progress && s.pending.length) {
      progress = false;
      for (let i = 0; i < s.pending.length; i++) {
        const t = s.pending[i];
        const ci = findCollectorFor(s, t.color);
        if (ci >= 0) {
          s.pending.splice(i, 1);
          const slot = s.collectors[ci].slots.length + inboundTo(s, ci);
          startFlight(s, { color: t.color, x0: t.x, y0: t.y, kind: 'collector', ci: ci, slot: slot, dur: 300 });
          progress = true;
          break;
        }
        const ei = firstEmptyExtra(s);
        if (ei >= 0) {
          s.pending.splice(i, 1);
          startFlight(s, { color: t.color, x0: t.x, y0: t.y, kind: 'extra', ei: ei, dur: 300 });
          progress = true;
          break;
        }
      }
    }
  }

  /* 把额外采集槽里同色的钉子转入有空位的采集器（新采集器出现 / 颜色变化后，以及每帧兜底）。
   * 同色有多只采集器有空位时用 findCollectorFor 挑「最接近集满」的那只（先到先消），
   * 让同色钉子集中在同一只采集器里，不会两只各装一半。 */
  function drainExtras(s) {
    const L = layout(s.vp);
    let progress = true;
    while (progress) {
      progress = false;
      for (let ei = 0; ei < s.extras.length; ei++) {
        const t = s.extras[ei];
        if (!t) continue;
        const ci = findCollectorFor(s, t.color);
        if (ci < 0) continue;
        s.extras[ei] = null;
        const p = L.extraSlot[ei];
        const slot = s.collectors[ci].slots.length + inboundTo(s, ci);
        startFlight(s, { color: t.color, x0: p.x, y0: p.y, kind: 'collector', ci: ci, slot: slot, dur: 320 });
        progress = true;
      }
    }
    flushPending(s);
  }

  /* 暂存额外槽（使用「清理额外槽」道具后出现的新一排额外插槽）里的钉子转入有空位的采集器。
   * 规则与 drainExtras 一致（findCollectorFor 选「最接近集满」的同色采集器，飞入后照常占槽、凑满 3 枚就消掉刷新）；
   * 区别是暂存槽只进不出：每飞走一枚，暂存槽就少一格（槽数 = 钉子数），全部飞走后整排消失，只剩原本的 5 格额外采集槽。
   * 刚用道具后的 STASH_IN_MS 内暂不转出（等钉子先「移入」暂存槽）。 */
  function drainStaging(s) {
    const st = s.stash;
    if (!st || !st.nails.length) return;
    if (st.t < STASH_IN_MS) return;
    const L = layout(s.vp, st.nails.length);
    const remain = [];
    let any = false;
    for (let i = 0; i < st.nails.length; i++) {
      const t = st.nails[i];
      const ci = findCollectorFor(s, t.color);
      if (ci < 0) { remain.push(t); continue; }
      const p = L.stashSlot[i] || L.stashSlot[L.stashSlot.length - 1];
      const slot = s.collectors[ci].slots.length + inboundTo(s, ci);
      startFlight(s, { color: t.color, x0: p.x, y0: p.y, kind: 'collector', ci: ci, slot: slot, dur: 320 });
      any = true;
    }
    if (any) {
      st.nails = remain;
      if (!st.nails.length) s.stash = null;
    }
  }

  function respawnCollector(s, ci) {
    const c = s.collectors[ci];
    /* 新颜色由控制器决定（未配置规则时与原逻辑一致：避开旧颜色和另一只采集器的颜色） */
    c.color = nextCollectorColor(s, ci);
    c.slots = [];
    c.phase = 'in';
    c.animT = 0;
    c.bornSeq = nextBornSeq();
    drainExtras(s);
    drainStaging(s);
  }

  /* 阶段推进：当前阶段的钉子全部拔完后进入下一阶段（更新「阶段 k」指示并给出提示） */
  function trackStage(s) {
    const act = activeStage(s);
    const now = act ? act.stage : 0;
    if (now === s.stageNow) return;
    s.stageNow = now;
    if (now > 0 && ctlRules().length) {
      showHint(s, '进入阶段 ' + now + ' · ' + NF.layerLabel(Play.level, act.layer), false, 1800);
    }
  }

  function onFlightDone(s, f) {
    if (f.kind === 'collector') {
      const c = s.collectors[f.ci];
      if (c && c.phase !== 'out' && c.color === f.color) {
        c.slots.push({ color: f.color, popT: 0.2 });
        if (c.slots.length >= COLLECTOR_SLOTS) {
          c.phase = 'out';
          c.animT = 0;
        }
      } else {
        /* 极端兜底：目标采集器已变化，按规则重新分配 */
        if (!routeManualToken(s, f.color, f.x1, f.y1)) pushPending(s, f.color, f.x1, f.y1);
      }
    } else {
      /* 额外槽的钉子落地时，如果场上已经有了同色且有空位的采集器（飞行途中刚刷出来的），
       * 直接改飞采集器，否则才放进额外采集槽（放不下就暂存） */
      if (findCollectorFor(s, f.color) >= 0) {
        if (!routeManualToken(s, f.color, f.x1, f.y1)) pushPending(s, f.color, f.x1, f.y1);
      } else if (f.ei >= 0 && f.ei < s.extras.length && !s.extras[f.ei]) {
        s.extras[f.ei] = { color: f.color, popT: 0.2 };
      } else {
        const idx = firstEmptyExtra(s);
        if (idx >= 0) s.extras[idx] = { color: f.color, popT: 0.2 };
        else pushPending(s, f.color, f.x1, f.y1);
      }
    }
    flushPending(s);
  }

  function showHint(s, text, warn, dur) {
    s.hint = { text: text, t: 0, dur: dur || 2000, warn: !!warn };
  }

  function collectionsSettled(s) {
    if (s.flights.length || s.pending.length) return false;
    for (const t of s.extras) if (t) return false;
    if (s.stash && s.stash.nails.length) return false;
    for (const c of s.collectors) {
      if (c.phase !== 'idle' || c.slots.length >= COLLECTOR_SLOTS) return false;
    }
    return true;
  }
  function updateCollections(s, dt) {
    if (s.hint) {
      s.hint.t += dt;
      if (s.hint.t >= s.hint.dur) s.hint = null;
    }
    if (s.shakeT > 0) s.shakeT = Math.max(0, s.shakeT - dt);
    for (const c of s.collectors) {
      for (const t of c.slots) {
        if (t.popT > 0) t.popT = Math.max(0, t.popT - dt / 1000);
      }
      if (c.phase === 'out') {
        c.animT += dt;
        if (c.animT >= OUT_MS) respawnCollector(s, s.collectors.indexOf(c));
      } else if (c.phase === 'in') {
        c.animT += dt;
        if (c.animT >= IN_MS) { c.phase = 'idle'; c.animT = 0; }
      }
    }
    for (const t of s.extras) {
      if (t && t.popT > 0) t.popT = Math.max(0, t.popT - dt / 1000);
    }
    if (s.stash) {
      if (s.stash.t < STASH_IN_MS) {
        s.stash.t = Math.min(STASH_IN_MS, s.stash.t + dt);
        if (s.stash.t >= STASH_IN_MS) {
          for (const t of s.stash.nails) t.popT = 0.2;   /* 移入落位后的弹入 */
        }
      }
      for (const t of s.stash.nails) {
        if (t.popT > 0) t.popT = Math.max(0, t.popT - dt / 1000);
      }
    }
    for (let i = s.flights.length - 1; i >= 0; i--) {
      const f = s.flights[i];
      f.t += dt;
      if (f.t >= f.dur) {
        s.flights.splice(i, 1);
        onFlightDone(s, f);
      }
    }
    /* 飞行途中采集器可能刷新成了额外槽 / 暂存额外槽里同色钉子的颜色，
     * 所以每帧兜一次：额外槽、暂存槽里同色钉子只要有采集器收就立刻飞过去，不会残留 */
    drainExtras(s);
    drainStaging(s);
    flushPending(s);
  }

  /* ---------- 物理世界 ---------- */

  const PLANK_BODY_OPTS = {
    density: 0.0014,
    friction: 0.5,
    frictionStatic: 0.8,
    frictionAir: 0.006,
    restitution: 0.04,
    slop: 0.03
  };

  /* 钉子（零长度销）约束的阻尼。Matter 的约束阻尼会直接抵消钉点处的相对速度，等于给绕钉摆动「踩刹车」：
   * 旧值 0.08 时被钉住的木板绕钉转 90° 要 9～17 秒才靠近平衡位置（慢动作），重力感很弱。
   * 降到 0.002 后：绕钉摆到平衡位置约 1.4～1.9 秒，越过平衡点约 20% 后回摆，5～6 秒停稳；
   * 静置 / 双钉固定的稳定性不变（钉点误差 < 0.03px，不会飘走）。
   * 转动惯量保持 Matter 默认（Body._inertiaScale = 4）：再调小会让销约束的投影过冲发散（实测 ×0.7 即飞）。 */
  const PIN_DAMPING = 0.002;

  /* 复合刚体（凹多边形木板由三角剖分拼成）的转动惯量修正：
   * Matter.js 的 Body.setParts 只把各部件绕自身质心的转动惯量相加，漏掉了平行轴项 Σ m·d²，
   * 部件越多、离质心越远，整体转动惯量就越被低估（自绘的星形、花瓣等凹形能小好几倍）。
   * 钉子约束一施加扭矩就会过冲，表现为试玩时木板疯狂旋转甚至飞出去。
   * 这里按平行轴定理补上缺失的项；Matter 给单刚体的转动惯量乘了 _inertiaScale（=4）做稳定化，
   * 所以平行轴项也乘同一系数，保持与矩形等单刚体一致。 */
  function fixCompoundInertia(body) {
    const k = M.Body._inertiaScale || 4;
    let inertia = 0;
    for (let i = 1; i < body.parts.length; i++) {
      const p = body.parts[i];
      const dx = p.position.x - body.position.x;
      const dy = p.position.y - body.position.y;
      inertia += p.inertia + k * p.mass * (dx * dx + dy * dy);
    }
    if (isFinite(inertia) && inertia > 0) M.Body.setInertia(body, inertia);
  }

  /* 按木板形状创建物理刚体：
   * - 矩形：直接 rectangle；
   * - 圆形/三角/半圆/自绘凸多边形：一条 fromVertices 刚体（顶点直接给最终朝向的世界坐标）；
   * - 凹多边形：三角剖分后拼成复合刚体（并修正转动惯量）；剖分失败时退回凸包。
   * 顶点已经是旋转 θ 后的世界坐标，因此创建完再把 angle / anglePrev 同步为 θ：
   * 之后引擎按增量旋转，角度基准与约束、渲染保持一致。 */
  function makePlankBody(o) {
    const theta = o.angle || 0;
    const shape = o.shape || 'rect';
    if (shape === 'rect') {
      return M.Bodies.rectangle(o.x, o.y, o.w, o.h, Object.assign({ angle: theta }, PLANK_BODY_OPTS));
    }
    let body = null;
    const worldPoly = NF.plankWorldPoly(o);
    const mk = (poly) => {
      const c = M.Vertices.centre(poly);
      return M.Bodies.fromVertices(
        c.x, c.y,
        [poly.map(p => ({ x: p.x, y: p.y }))],
        Object.assign({}, PLANK_BODY_OPTS)
      );
    };
    if (shape === 'circle') {
      body = mk(worldPoly);
    } else {
      let pieces = null;
      if (NF.polygonConvex(worldPoly)) {
        pieces = [worldPoly];
      } else {
        const tris = NF.triangulate(worldPoly);
        pieces = (tris && tris.length) ? tris : [NF.convexHull(worldPoly)];
      }
      if (pieces.length <= 1) {
        body = mk(pieces[0] || worldPoly);
      } else {
        const list = pieces.map(mk).filter(Boolean);
        if (list.length === 1) body = list[0];
        else if (list.length > 1) {
          body = M.Body.create(Object.assign({ parts: list }, PLANK_BODY_OPTS));
          fixCompoundInertia(body);
        }
      }
    }
    if (!body) body = M.Bodies.rectangle(o.x, o.y, o.w, o.h, Object.assign({ angle: theta }, PLANK_BODY_OPTS));
    body.angle = theta;
    body.anglePrev = theta;
    return body;
  }

  /* 物理刚体的质心 ≠ 木板包围盒中心（非对称形状）：换算回绘制用的中心点与角度。
   * off = 创建时 (质心 − 木板中心)；木板转过 d 角后，绘制中心 = 质心 − rotate(off, d)。 */
  function plankDrawPos(p) {
    const b = p.body;
    const off = p.off || { x: 0, y: 0 };
    const d = b.angle - (p.data.angle || 0);
    const c = Math.cos(d), s = Math.sin(d);
    return {
      x: b.position.x - (off.x * c - off.y * s),
      y: b.position.y - (off.x * s + off.y * c),
      angle: b.angle
    };
  }

  function plankVisual(p) {
    const pos = plankDrawPos(p);
    const d = p.data;
    return {
      x: pos.x, y: pos.y,
      w: d.w, h: d.h,
      angle: pos.angle,
      /* 试玩里木板颜色按层随机生成（p.color），缺省时才回退到关卡里作者填的颜色 */
      color: p.color || d.color,
      shape: d.shape || 'rect',
      pts: d.pts
    };
  }

  function buildWorld(level, view, vp) {
    const engine = M.Engine.create({
      positionIterations: 10,
      velocityIterations: 6,
      constraintIterations: 8,
      gravity: { x: 0, y: level.gravity, scale: 0.001 },
      enableSleeping: false
    });

    const state = {
      engine: engine,
      planks: [],
      anchors: [],
      nails: [],
      confetti: [],
      confettiSpawned: false,
      elapsed: 0,
      pulled: 0,
      ended: false,
      failed: false,
      failReason: null,
      finalTime: 0,
      winReadySince: 0,
      hoverId: null,
      lastHudAt: -999,
      planksById: {},
      anchorsById: {},
      /* 采集玩法（采集器颜色在钉子建好后由控制器生成，见 assignNailColors / initCollectors） */
      collectors: [],
      extras: new Array(EXTRA_SLOTS).fill(null),
      /* 暂存额外槽（道具②「清理额外槽」）：null 或 { nails: [{ color, popT, from }], t }
       * 原额外槽里的钉子原样移进来；槽数 = nails.length（最多 EXTRA_SLOTS = 5），整排居中画在原额外槽下方；
       * t 是「移入」动画计时（STASH_IN_MS 后暂存钉子才允许飞向同色采集器；from = 原额外槽下标，仅供移入动画取起点） */
      stash: null,
      flights: [],
      pending: [],
      shakeT: 0,
      hint: null,
      stages: [],
      stageNow: 0,
      /* 道具（每局各 1 次）：reroll 随机重排盘上钉子颜色 / clear 把额外采集槽的钉子移到暂存额外槽 / shrink 钉子缩小为 1/2 */
      tools: { reroll: 1, clear: 1, shrink: 1 },
      clearInfo: null,
      nailShrink: false,
      /* 圆形底板：棋盘最底层的圆形底板可以旋转（turn.angle 弧度，顺时针为正，同屏幕方向）。
       * 平台、钉子与木板都放在底板上（物理世界 = 底板坐标系）；纸面、回收线和界面固定在纸面坐标系里保持正立不动。
       * 底板坐标 → 纸面坐标：绕棋盘中心顺时针转 a（见 plateToWorld / worldToPlate）。
       * 重力在纸面 / 屏幕系里始终竖直向下，换算到底板坐标系就是方向 (sin a, cos a)（见 applyTurnGravity）。 */
      turn: { angle: 0 },
      plateActive: false,   /* 是否正在按住拖动底板（渲染高亮 + 角度读数用） */
      /* 每层木板颜色（每局从「试玩木板配色」里随机：同层同色，并尽量与上下各 4 层不重复），见 assignPlankLayerColors */
      plankLayerColors: {},
      view: view || Play.view,
      vp: vp || Play.vp || DEFAULT_VP
    };

    /* 静态平台（按层从低到高创建，绘制时也按层叠放；刚体带 _nfLayer，跨层不碰撞） */
    const sorted = level.objects.slice().sort((a, b) => (a.layer || 0) - (b.layer || 0));
    sorted.forEach(o => {
      if (o.type !== 'anchor') return;
      const body = tagBody(M.Bodies.rectangle(o.x, o.y, o.w, o.h, {
        isStatic: true,
        angle: o.angle || 0,
        friction: 0.6,
        frictionStatic: 0.9
      }), o.layer);
      body.label = o.id;
      state.anchors.push({ data: o, body: body });
      state.anchorsById[o.id] = { data: o, body: body };
    });

    /* 木板（按形状生成刚体） */
    sorted.forEach(o => {
      if (o.type !== 'plank') return;
      const body = tagBody(makePlankBody(o), o.layer);
      body.label = o.id;
      const entry = {
        data: o,
        body: body,
        off: { x: body.position.x - o.x, y: body.position.y - o.y }
      };
      state.planks.push(entry);
      state.planksById[o.id] = entry;
    });

    /* 木板颜色每局从「试玩木板配色」（level.plankPalette）里随机：同一层的木板同色，并尽量避开上下各 4 层的颜色 */
    state.plankLayerColors = assignPlankLayerColors(level);
    for (const p of state.planks) p.color = state.plankLayerColors[p.data.layer || 0] || p.data.color;

    M.Composite.add(engine.world, state.anchors.map(a => a.body));
    M.Composite.add(engine.world, state.planks.map(p => p.body));

    /* 钉子与约束（颜色在每次试玩开始时分配：阶段 1 配了「最多钉子」规则时按保底分色） */
    const constraints = [];
    sorted.forEach(o => {
      if (o.type !== 'nail') return;

      const cover = NF.bodiesUnderNail(level, o);
      const plankBodies = cover.planks
        .map(p => state.planksById[p.id])
        .filter(Boolean);
      const anchorBodies = cover.anchors
        .map(a => state.anchorsById[a.id])
        .filter(Boolean);

      const ns = {
        data: o,
        color: '',
        removed: false,
        /* r0 = 实际生效的钉帽半径（钉子基础半径 r × 关卡「钉子大小」倍率）；r = 当前显示的半径
         * （「缩小钉子」道具会把 r 减半；r 只影响显示、点击范围和遮挡判定，不改变钉子与木板的固定关系） */
        r0: NF.nailRadius(o, level),
        r: 0,
        constraints: [],
        follow: null,
        local: null,
        anchorCount: anchorBodies.length,
        plankCount: plankBodies.length,
        plankIds: plankBodies.map(p => p.data.id),
        coverBodies: []
      };
      ns.r = ns.r0;

      plankBodies.forEach(p => ns.coverBodies.push(p.body));
      anchorBodies.forEach(a => ns.coverBodies.push(a.body));

      if (plankBodies.length > 0) {
        const primary = plankBodies[0];
        ns.follow = primary.body;
        ns.local = M.Vector.rotate(
          M.Vector.sub({ x: o.x, y: o.y }, primary.body.position),
          -primary.body.angle
        );

        const worldPin = plankBodies.length === 1 || anchorBodies.length > 0;
        if (worldPin) {
          /* 注意：Matter.js 的 pointA 以「创建时刚体的世界朝向」为基准（初始 angleA = body.angle），
           * 因此这里传世界系下的偏移量，不能传旋转前的局部坐标，否则旋转过的木板会被钉歪。 */
          const c = M.Constraint.create({
            bodyA: primary.body,
            pointA: { x: o.x - primary.body.position.x, y: o.y - primary.body.position.y },
            pointB: { x: o.x, y: o.y },
            length: 0,
            stiffness: 1,
            damping: PIN_DAMPING,
            render: { visible: false }
          });
          ns.constraints.push(c);
          constraints.push(c);
        }

        for (let i = 1; i < plankBodies.length; i++) {
          const other = plankBodies[i];
          const c = M.Constraint.create({
            bodyA: primary.body,
            pointA: { x: o.x - primary.body.position.x, y: o.y - primary.body.position.y },
            bodyB: other.body,
            pointB: { x: o.x - other.body.position.x, y: o.y - other.body.position.y },
            length: 0,
            stiffness: 1,
            damping: PIN_DAMPING,
            render: { visible: false }
          });
          ns.constraints.push(c);
          constraints.push(c);
        }
      }
      state.nails.push(ns);
    });
    M.Composite.add(engine.world, constraints);
    refreshExclusions(state);

    /* 采集器颜色控制器：先按规则与颜色数量限制给钉子分色，再生成两只采集器 */
    state.stages = ctlStages(level);
    state.stageOfLayer = {};
    for (let i = 0; i < state.stages.length; i++) state.stageOfLayer[state.stages[i]] = i + 1;
    state.colorOrder = makeColorOrder();
    assignNailColors(state);
    state.collectors = [makeCollector(''), makeCollector('')];
    state.collectors[0].bornSeq = nextBornSeq();
    state.collectors[1].bornSeq = nextBornSeq();
    initCollectors(state);
    const act0 = activeStage(state);
    state.stageNow = act0 ? act0.stage : 0;
    if (ctlRules().length && act0) {
      const counts0 = stageColorCounts(state, act0.layer);
      showHint(state, '阶段 ' + act0.stage + ' 钉子：' + countsBrief(counts0) +
        ' → 采集器 ' + colorName(state.collectors[0].color) + ' + ' + colorName(state.collectors[1].color), false, 2600);
    }

    return state;
  }

  Play.setView = function (view, vp) {
    if (view) Play.view = view;
    if (vp) Play.vp = vp;
    if (Play.state) {
      if (view) Play.state.view = view;
      if (vp) Play.state.vp = vp;
    }
  };

  Play.start = function (level, callbacks, view, vp) {
    Play.stop();
    Play.level = NF.clone(level);
    Play.callbacks = callbacks || {};
    if (view) Play.view = view;
    if (vp) Play.vp = vp;
    Play.state = buildWorld(Play.level, view || Play.view, vp || Play.vp);
    Play.active = true;
    emitHud(0, true);
  };

  Play.stop = function () {
    if (Play.state && Play.state.engine) {
      M.Engine.clear(Play.state.engine);
      M.Composite.clear(Play.state.engine.world, false, true);
    }
    Play.active = false;
    Play.level = null;
    Play.state = null;
  };

  Play.reset = function () {
    if (!Play.level) return;
    const keepLevel = Play.level;
    const keepCb = Play.callbacks;
    Play.stop();
    Play.level = keepLevel;
    Play.callbacks = keepCb;
    Play.state = buildWorld(keepLevel, Play.view, Play.vp);
    Play.active = true;
    emitHud(0, true);
  };

  function nailsLeft() {
    if (!Play.state) return 0;
    return Play.state.nails.filter(n => !n.removed).length;
  }

  function emitHud(force, initial) {
    const s = Play.state;
    if (!s || !Play.callbacks || !Play.callbacks.onHud) return;
    Play.callbacks.onHud({
      nailsLeft: nailsLeft(),
      totalNails: s.nails.length,
      timeMs: s.ended ? s.finalTime : s.elapsed,
      ended: s.ended,
      failed: !!s.failed
    });
  }

  function currentNailPos(ns) {
    if (ns.follow) {
      const p = M.Vector.rotate(ns.local, ns.follow.angle);
      return { x: ns.follow.position.x + p.x, y: ns.follow.position.y + p.y };
    }
    return { x: ns.data.x, y: ns.data.y };
  }
  Play.currentNailPos = currentNailPos;

  function maxLayerOf(level) {
    let m = Math.max(0, (level.layers || 1) - 1);
    for (const o of level.objects) {
      if (o.type === 'nail') continue;
      m = Math.max(m, o.layer || 0);
    }
    return m;
  }

  /* 木板颜色每局随机：
   * - 可选颜色 = 关卡设置里的「试玩木板配色」level.plankPalette（任意合法 HEX，去重、最多 12 种；缺省 / 空 = 默认 8 个糖果色）；
   * - 同一层的木板同色，且尽量和上下各 4 层颜色都不重复——从最上层往下逐层挑，每层避开上面 4 层已经选过的颜色；
   * - 选中的颜色不够避开时退而求其次：先只避开紧邻的上一层颜色，仍无解就在选中的颜色里随机；
   *   只选 1 种颜色时，所有层都会是该颜色。 */
  function assignPlankLayerColors(level) {
    const full = NF.PLANK_COLORS;
    const want = level && Array.isArray(level.plankPalette) ? level.plankPalette : [];
    let palette = [];
    for (let i = 0; i < want.length && palette.length < NF.PLANK_PALETTE_MAX; i++) {
      const c = String(want[i] || '').trim().toUpperCase();
      if (NF.isHexColor(c) && palette.indexOf(c) < 0) palette.push(c);
    }
    if (!palette.length) palette = full.slice();
    const top = maxLayerOf(level);
    const byLayer = {};
    for (let li = top; li >= 0; li--) {
      const used = {};
      for (let k = 1; k <= 4; k++) {
        const c = byLayer[li + k];
        if (c) used[c] = true;
      }
      let avail = palette.filter(function (c) { return !used[c]; });
      if (!avail.length) {
        const prev = byLayer[li + 1];
        avail = palette.filter(function (c) { return c !== prev; });
        if (!avail.length) avail = palette;
      }
      byLayer[li] = avail[(Math.random() * avail.length) | 0] || palette[0];
    }
    return byLayer;
  }

  /* 图层可见窗口：从上到下只正常显示 4 个「还有钉子的层」，第 5 个这样的层显示为灰色剪影，再往下隐藏。
   * 「还有钉子的层」按 s.stages（有配置阶段时按阶段从高到低）的顺序检查；某一整层的钉子全部拔光后它就不再占窗口，
   * 原本的剪影层顺位变成正常层，后面的下一层补上剪影。
   * 没有钉子的层（例如已清空层的残留木板、没有钉子阶段之外的非阶段层）始终按正常图层绘制（残留木板照常下落）。 */
  function aliveStages(s) {
    s = s || Play.state;
    const out = [];
    if (!s) return out;
    for (let i = 0; i < s.stages.length; i++) {
      const L = s.stages[i];
      for (let k = 0; k < s.nails.length; k++) {
        const ns = s.nails[k];
        if (!ns.removed && (ns.data.layer || 0) === L) { out.push(L); break; }
      }
    }
    return out;
  }
  function layerView(s) {
    s = s || Play.state;
    if (!s || !Play.level) {
      return { normal: {}, hidden: {}, silhouette: -1, alive: [], normalCount: 0, silhouetteCount: 0, hiddenCount: 0 };
    }
    const maxLayer = maxLayerOf(Play.level);
    const alive = aliveStages(s);
    const normal = {}, hidden = {};
    for (let li = 0; li <= maxLayer; li++) normal[li] = true;
    let silhouette = -1;
    for (let i = LAYER_WINDOW; i < alive.length; i++) {
      const L = alive[i];
      normal[L] = false;
      if (i === LAYER_WINDOW) silhouette = L;
      else hidden[L] = true;
    }
    return {
      normal: normal,
      hidden: hidden,
      silhouette: silhouette,
      alive: alive,
      normalCount: Math.min(LAYER_WINDOW, alive.length),
      silhouetteCount: alive.length > LAYER_WINDOW ? 1 : 0,
      hiddenCount: Math.max(0, alive.length - LAYER_WINDOW - 1)
    };
  }

  /* 钉帽是否被更高图层的木板 / 平台 / 钉子盖住了一部分：
   * 只要盖住一点就点不到，钉帽完全露在面（画面上最上面）才能点击。
   * 用钉帽圆（半径 = ns.r，可能是被道具缩小后的半径）与上层木板形状 / 平台矩形 / 上层钉帽圆求交。 */
  function nailCovered(s, ns) {
    const p = currentNailPos(ns);
    const r = ns.r;
    const L = ns.data.layer || 0;
    for (let i = 0; i < s.planks.length; i++) {
      const pl = s.planks[i];
      if ((pl.data.layer || 0) <= L) continue;
      if (NF.circleOverlapsPlank(p.x, p.y, r, plankVisual(pl))) return true;
    }
    for (let i = 0; i < s.anchors.length; i++) {
      const a = s.anchors[i];
      if ((a.data.layer || 0) <= L) continue;
      if (NF.circleOverlapsRect(p.x, p.y, r, a.data)) return true;
    }
    for (let i = 0; i < s.nails.length; i++) {
      const other = s.nails[i];
      if (other === ns || other.removed) continue;
      if ((other.data.layer || 0) <= L) continue;
      const op = currentNailPos(other);
      const rr = r + other.r;
      const dx = p.x - op.x, dy = p.y - op.y;
      if (dx * dx + dy * dy < rr * rr - 1e-6) return true;
    }
    return false;
  }

  /* 从上往下逐层查找可点击的钉子：上层钉子 → 上层木板/平台（遮挡）→ 下一层 …
   * 钉子只作用于所在图层；钉帽被上层木板 / 平台 / 钉子盖住一部分时点不到（只有完全露出的钉子才能点）。 */
  Play.findNailAt = function (sx, sy, view) {
    const s = Play.state;
    const level = Play.level;
    if (!s || !level || s.ended) return null;
    /* 屏幕坐标 → 纸面坐标 → 底板坐标（底板坐标系才是平台 / 木板 / 钉子 / 钉帽所在的地方） */
    const wp = R.screenToWorld(sx, sy, view);
    const world = worldToPlate(wp.x, wp.y, turnOf(s));
    const top = maxLayerOf(level);
    const lvView = layerView(s);

    for (let li = top; li >= 0; li--) {
      /* 剪影层和隐藏层：不可点击，也不遮挡下面 */
      if (!lvView.normal[li]) continue;
      /* 1) 该层最靠上的钉子（同一层里钉子总是画在木板之上）；被更高层盖住一部分的跳过 */
      let best = null;
      let bestD = Infinity;
      for (const ns of s.nails) {
        if (ns.removed || (ns.data.layer || 0) !== li) continue;
        const p = currentNailPos(ns);
        /* 底板系里的距离 × 视图缩放 = 屏幕像素距离（底板旋转不改变长度） */
        const d = NF.pointDist(world.x, world.y, p.x, p.y) * view.scale;
        const hitR = Math.max(15, (ns.r + 8) * view.scale);
        if (d <= hitR && d < bestD && !nailCovered(s, ns)) {
          bestD = d;
          best = ns;
        }
      }
      if (best) return best;

      /* 2) 该层的木板 / 平台挡住了下面的钉子 */
      for (const p of s.planks) {
        if ((p.data.layer || 0) !== li) continue;
        if (NF.pointInPlank(world.x, world.y, plankVisual(p))) return null;
      }
      for (const a of s.anchors) {
        if ((a.data.layer || 0) !== li) continue;
        if (NF.pointInRect(world.x, world.y, a.data)) return null;
      }
    }
    return null;
  };

  /* 「钉子缩小」道具的效果只维持到下一枚钉子离开棋盘：拔掉 / 随板自动回收任意一枚钉子后，
   * 其余还钉在棋盘上的钉子立刻恢复原来的大小（ns.r = ns.r0），效果结束。 */
  function expireShrink(s) {
    if (!s || !s.nailShrink) return false;
    s.nailShrink = false;
    let any = false;
    for (const ns of s.nails) {
      if (ns.removed) continue;
      ns.r = ns.r0;
      any = true;
    }
    if (any) showHint(s, '钉子缩小效果结束：其余钉子恢复原来的大小', false, 1800);
    return true;
  }

  function detachNail(s, ns) {
    if (ns.removed) return;
    ns.removed = true;
    for (const c of ns.constraints) {
      M.Composite.remove(s.engine.world, c);
    }
    ns.constraints = [];
    refreshExclusions(s);
    /* 取走一枚钉子 → 缩小效果结束，剩余钉子恢复原大小 */
    expireShrink(s);
  }

  /* 拔掉一枚钉子（按当前视角换算成屏幕上的起点，飞向采集器/采集槽） */
  Play.removeNail = function (ns) {
    const s = Play.state;
    if (!s || !ns || ns.removed || s.ended) return false;
    const pos = currentNailPos(ns);
    const wp = plateToWorld(pos.x, pos.y, turnOf(s));   /* 底板坐标 → 纸面坐标（纸面正立，再按视图换算到屏幕） */
    const sp = R.worldToScreen(wp.x, wp.y, s.view || Play.view || { panX: 0, panY: 0, scale: 1 });
    detachNail(s, ns);
    s.pulled += 1;
    if (!routeManualToken(s, ns.color, sp.x, sp.y)) {
      pushPending(s, ns.color, sp.x, sp.y);
    }
    emitHud(true);
    return true;
  };

  Play.tap = function (sx, sy, view) {
    const s = Play.state;
    if (!s || s.ended) return false;
    const ns = Play.findNailAt(sx, sy, view);
    if (!ns) return false;
    if (!canPlaceToken(s, ns.color)) {
      s.shakeT = 420;
      showHint(s, '额外采集槽满了：再放异色钉子就通关失败', true, 2200);
      return false;
    }
    return Play.removeNail(ns);
  };

  Play.updateHover = function (sx, sy, view) {
    if (!Play.state || Play.state.ended) {
      if (Play.state) Play.state.hoverId = null;
      return null;
    }
    const ns = Play.findNailAt(sx, sy, view);
    const id = ns ? ns.data.id : null;
    Play.state.hoverId = id;
    return id;
  };

  Play.step = function (dt) {
    const s = Play.state;
    if (!s) return;
    dt = NF.clamp(dt, 0, 50);

    if (!s.ended) {
      s.elapsed += dt;

      /* 圆形底板：重力在纸面 / 屏幕系里始终竖直向下，换算到底板坐标系后方向随底板旋转角度变化 */
      applyTurnGravity(s);

      s.accum = (s.accum || 0) + dt;
      let loops = 0;
      while (s.accum >= FIXED_STEP && loops < 4) {
        M.Engine.update(s.engine, FIXED_STEP);
        s.accum -= FIXED_STEP;
        loops++;
      }
      if (s.accum > FIXED_STEP * 4) s.accum = 0;

      updateCollections(s, dt);
      trackStage(s);
      rescueExtras(s);
      checkFail(s);
      if (!s.ended) checkWin(s);

      if (s.elapsed - s.lastHudAt > 100) {
        s.lastHudAt = s.elapsed;
        emitHud();
      }
    }

    /* 彩带特效 */
    for (let i = s.confetti.length - 1; i >= 0; i--) {
      const c = s.confetti[i];
      c.t += dt / 1000;
      if (c.t > c.life) { s.confetti.splice(i, 1); continue; }
      c.vy += 860 * dt / 1000;
      c.x += c.vx * dt / 1000;
      c.y += c.vy * dt / 1000;
      c.rot += c.vr * dt / 1000;
      c.vx *= (1 - 0.45 * dt / 1000);
    }
  };

  /* ---------- 圆形底板（旋转底板上的平台 / 木板 / 钉子，纸面和界面保持正立不动） ----------
   * 棋盘最底层是一块圆形底板（半径 Play.plateRadius()，圆心 = 棋盘中心）。玩家在底板上按住并滑动即可转动它，
   * 底板上的平台、钉子以及被钉子钉着的木板跟着一起绕棋盘中心旋转 turn.angle（弧度，顺时针为正，同屏幕方向）。
   * 纸面（背景、网格、回收线 / 回收区）和界面固定在纸面坐标系里，不旋转、不缩放。
   * 物理模拟仍在底板坐标系（= Matter 世界坐标系）里进行，刚体 / 约束 / 碰撞都不用换算；
   * 重力在纸面 / 屏幕系里始终竖直向下，换算到底板坐标系后方向 = (sin a, cos a)（a = 底板旋转角）。
   * 所以转动底板后，被钉子钉在原位的木板会受到侧向分力而绕钉子摆动、角度持续变化，直到再次平衡。 */

  function turnOf(s) { return (s && s.turn && s.turn.angle) || 0; }

  /* 底板坐标（Matter 世界）→ 纸面坐标：绕棋盘中心顺时针转 a */
  function plateToWorld(x, y, a) {
    const lv = Play.level;
    if (!a || !lv) return { x: x, y: y };
    const cx = lv.width / 2, cy = lv.height / 2;
    const dx = x - cx, dy = y - cy, c = Math.cos(a), s = Math.sin(a);
    return { x: cx + dx * c - dy * s, y: cy + dx * s + dy * c };
  }
  /* 纸面坐标 → 底板坐标（plateToWorld 的逆运算） */
  function worldToPlate(x, y, a) {
    const lv = Play.level;
    if (!a || !lv) return { x: x, y: y };
    const cx = lv.width / 2, cy = lv.height / 2;
    const dx = x - cx, dy = y - cy, c = Math.cos(a), s = Math.sin(a);
    return { x: cx + dx * c + dy * s, y: cy - dx * s + dy * c };
  }
  /* 木板在纸面坐标系里的最低点（掉落 / 回收判定用：回收线固定在纸面上，不跟着底板转） */
  function plankPaperMinY(body, a) {
    if (!a) return body.bounds.min.y;
    const lv = Play.level;
    if (!lv) return body.bounds.min.y;
    const cx = lv.width / 2, cy = lv.height / 2, c = Math.cos(a), s = Math.sin(a);
    let minY = Infinity;
    for (const v of body.vertices) {
      const wy = cy + (v.x - cx) * s + (v.y - cy) * c;
      if (wy < minY) minY = wy;
    }
    return minY;
  }

  function applyTurnGravity(s) {
    const lv = Play.level;
    if (!s || !s.engine || !lv) return;
    const a = turnOf(s);
    s.engine.gravity.x = lv.gravity * Math.sin(a);
    s.engine.gravity.y = lv.gravity * Math.cos(a);
  }

  /* 圆形底板的半径（关卡世界单位）：以棋盘中心为圆心，取短边的一半并给纸边留 6px */
  Play.plateRadius = function () {
    const lv = Play.level;
    if (!lv) return 0;
    return Math.max(40, Math.min(lv.width, lv.height) / 2 - 6);
  };
  Play.turnAngle = function () { return turnOf(Play.state); };
  Play.canTurn = function () {
    const s = Play.state;
    return !!(s && s.turn && !s.ended);
  };
  Play.setPlateActive = function (on) {
    if (Play.state) Play.state.plateActive = !!on;
  };
  Play.setTurn = function (a) {
    const s = Play.state;
    if (!s || !s.turn) return false;
    if (s.ended) return false;
    s.turn.angle = NF.normAngle(a);
    applyTurnGravity(s);
    return true;
  };
  Play.rotateTurn = function (d) {
    const s = Play.state;
    if (!s || !s.turn) return false;
    if (s.ended) return false;
    if (!isFinite(d) || !d) return false;
    s.turn.angle = NF.normAngle(s.turn.angle + d);
    applyTurnGravity(s);
    return true;
  };

  /* 收尾：棋盘上的钉子全部拔完、没有飞行中的钉子时，如果额外采集槽或暂存额外槽里还残留着钉子，
   * 而场上的采集器都收不了（正常流程里每种颜色的总数是 3 的倍数，残留的是凑不满一组的同色钉子；
   * 「清理额外槽」道具只是把钉子原样挪进暂存额外槽，不改变各色总数），
   * 就把一只采集器换成残留最多的颜色，让这些钉子飞进去（凑满 3 枚就消掉并刷新）——
   * 保证最后一枚钉子一定是「放进采集器刚好把采集器填满」然后过关，不会卡在收尾阶段。 */
  function rescueExtras(s) {
    if (s.ended) return;
    if (s.flights.length || s.pending.length) return;
    for (const ns of s.nails) if (!ns.removed) return;   /* 盘上还有钉子时不收尾 */
    const cnt = {};
    let total = 0;
    for (let i = 0; i < s.extras.length; i++) {
      const t = s.extras[i];
      if (!t) continue;
      cnt[t.color] = (cnt[t.color] || 0) + 1;
      total += 1;
    }
    if (s.stash) {
      for (const t of s.stash.nails) {
        cnt[t.color] = (cnt[t.color] || 0) + 1;
        total += 1;
      }
    }
    if (!total) return;
    /* 残留最多的颜色（并列时按颜色表顺序） */
    let color = null, best = 0;
    for (let i = 0; i < NF.NAIL_COLORS.length; i++) {
      const cc = NF.NAIL_COLORS[i];
      if ((cnt[cc] || 0) > best) { best = cnt[cc]; color = cc; }
    }
    if (!color) return;
    /* 已有同色且有容量的采集器：正常流程（drainExtras / drainStaging）会收走，不用救 */
    for (let ci = 0; ci < s.collectors.length; ci++) {
      const c = s.collectors[ci];
      if (c.color === color && c.phase !== 'out' && collectorCapacity(s, ci) > 0) return;
    }
    /* 优先挑空闲的空采集器，其次挑正在出现动画里的空采集器，最后才换掉装着凑不满的残槽的采集器
     *（正在消失动画里的不能换） */
    let ci = -1;
    for (let i = 0; i < s.collectors.length && ci < 0; i++) {
      const c = s.collectors[i];
      if (c.phase === 'idle' && c.slots.length === 0) ci = i;
    }
    for (let i = 0; i < s.collectors.length && ci < 0; i++) {
      const c = s.collectors[i];
      if ((c.phase === 'in' || c.phase === 'idle') && c.slots.length === 0) ci = i;
    }
    for (let i = 0; i < s.collectors.length && ci < 0; i++) {
      const c = s.collectors[i];
      if (c.phase === 'idle') ci = i;
    }
    if (ci < 0) return;
    const c = s.collectors[ci];
    c.color = color;
    c.slots = [];
    c.phase = 'in';
    c.animT = 0;
    c.bornSeq = nextBornSeq();
    drainExtras(s);
    drainStaging(s);
    showHint(s, '额外槽的 ' + best + ' 枚' + colorName(color) + '钉子飞进了新采集器', false, 1800);
  }

  /* 通关失败：五个额外采集槽全部被占满（不会再靠自动刷新采集器颜色来救场）。
   * 每帧在采集流程推进（含落位、额外槽转出）之后、通关判定之前检查，失败优先于通关。 */
  function checkFail(s) {
    if (s.ended) return;
    for (let i = 0; i < s.extras.length; i++) {
      if (!s.extras[i]) return;
    }
    triggerFail(s);
  }

  function triggerFail(s) {
    s.failed = true;
    s.failReason = 'extras-full';
    s.ended = true;
    s.finalTime = s.elapsed;
    s.winReadySince = 0;
    s.hoverId = null;
    emitHud(true);
    if (Play.callbacks && Play.callbacks.onFail) {
      Play.callbacks.onFail({
        timeMs: s.finalTime,
        nailsLeft: nailsLeft(),
        totalNails: s.nails.length,
        pulled: s.pulled
      });
    }
  }

  function checkWin(s) {
    if (s.ended) return;
    const level = Play.level;
    if (level.winMode === 'drop' && autoClearFallenNails(s)) {
      s.lastHudAt = -999;
    }
    const nailsDone = s.nails.every(n => n.removed);
    let dropDone = true;
    if (level.winMode === 'drop') {
      /* 回收线固定在纸面上：木板在纸面坐标系里的最低点低于 clearY + 2 才算落进回收区（底板旋转不改变回收线的位置） */
      const a = turnOf(s);
      dropDone = s.planks.every(p => plankPaperMinY(p.body, a) > level.clearY + 2);
    }
    /* 采集也必须收尾：没有飞行中的钉子、额外槽清空、采集器不在刷新中 */
    const settled = collectionsSettled(s);
    if (nailsDone && dropDone && settled) {
      if (!s.winReadySince) s.winReadySince = s.elapsed;
      if (s.elapsed - s.winReadySince > 420) {
        triggerWin(s);
      }
    } else {
      s.winReadySince = 0;
    }
  }

  /* 掉落模式：木板已全部落到回收线以下（按纸面坐标系判定，回收线不随底板旋转）时，板上没拔掉的钉子随板回收并进入采集流程 */
  function autoClearFallenNails(s) {
    const level = Play.level;
    const view = s.view || Play.view || { panX: 0, panY: 0, scale: 1 };
    const a = turnOf(s);
    let changed = false;
    for (const ns of s.nails) {
      if (ns.removed || !ns.plankIds || !ns.plankIds.length) continue;
      let allDown = true;
      for (const id of ns.plankIds) {
        const p = s.planksById[id];
        if (!p || plankPaperMinY(p.body, a) <= level.clearY + 2) {
          allDown = false;
          break;
        }
      }
      if (!allDown) continue;
      const pos = currentNailPos(ns);
      const wp = plateToWorld(pos.x, pos.y, a);
      const sp = R.worldToScreen(wp.x, wp.y, view);
      ns.removed = true;
      ns.autoRemoved = true;
      for (const c of ns.constraints) {
        M.Composite.remove(s.engine.world, c);
      }
      ns.constraints = [];
      if (!routeManualToken(s, ns.color, sp.x, sp.y)) {
        pushPending(s, ns.color, sp.x, sp.y);
      }
      changed = true;
    }
    if (changed) {
      refreshExclusions(s);
      expireShrink(s);
    }
    return changed;
  }

  function triggerWin(s) {
    s.ended = true;
    s.finalTime = s.elapsed;
    emitHud(true);
    if (Play.callbacks && Play.callbacks.onWin) {
      Play.callbacks.onWin({
        timeMs: s.finalTime,
        nails: s.nails.length,
        pulled: s.pulled,
        auto: s.nails.length - s.pulled
      });
    }
  }

  /* ---------- 采集界面的屏幕坐标布局 ---------- */

  /* stashCount（可选）：当前暂存额外槽里的钉子数（0 / 缺省 = 不显示暂存槽）。
   * bottom 只算原采集区（视图适配 fitPlayView 用它，暂存槽出现时视图不重排）；
   * hintBottom 在暂存槽出现时顺延到暂存槽（含其标签）下方，提示条画在 hintBottom + 24。 */
  function layout(vp, stashCount) {
    const w = vp && vp.w ? vp.w : DEFAULT_VP.w;
    const cx = w / 2;
    /* 试玩 HUD 在右上角；舞台较窄（<1110px）时 HUD 可能与居中的采集器重叠，整体下移一档 */
    const top = w >= 1110 ? 12 : 62;
    const CW = 172;   /* 采集器卡片宽 */
    const CH = 62;    /* 采集器卡片高 */
    const GAP = 14;
    const totalW = CW * 2 + GAP;
    const x0 = Math.round(cx - totalW / 2);
    const y0 = top;
    const slotOff = [34, 86, 138];
    const collectors = [
      { x: x0, y: y0, w: CW, h: CH },
      { x: x0 + CW + GAP, y: y0, w: CW, h: CH }
    ];
    const collectorSlot = collectors.map(c => slotOff.map(ox => ({ x: c.x + ox, y: c.y + CH / 2 })));

    const ES = 40, EG = 8;
    const ew = ES * EXTRA_SLOTS + EG * (EXTRA_SLOTS - 1);
    const ex0 = Math.round(cx - ew / 2);
    const ey0 = y0 + CH + 10;
    const extraSlot = [];
    for (let i = 0; i < EXTRA_SLOTS; i++) {
      extraSlot.push({ x: ex0 + i * (ES + EG) + ES / 2, y: ey0 + ES / 2 });
    }
    /* 槽位右侧放不下「额外采集槽 n/5」标签时（窄屏手机）改放到槽位下方，并把它计入占用高度 */
    const labelBelow = ex0 + ew + 12 + 72 > w - 8;
    const bottom = ey0 + ES + (labelBelow ? 22 : 0);
    /* 暂存额外槽（道具②「清理额外槽」后出现的新一排额外插槽）：槽数 n = 钉子数（1～EXTRA_SLOTS），整排居中画在原额外槽下方；
     * 原额外槽标签在下方（labelBelow）时让开它那一行；暂存槽标签右侧放不下就放到槽位下方 */
    const n = Math.max(0, Math.min(EXTRA_SLOTS, stashCount | 0));
    const stashY = bottom + 8;
    let stashSlot = [];
    let stashRect = null;
    let stashLabelBelow = false;
    let hintBottom = bottom;
    if (n > 0) {
      const sw = ES * n + EG * (n - 1);
      const sx0 = Math.round(cx - sw / 2);
      for (let i = 0; i < n; i++) {
        stashSlot.push({ x: sx0 + i * (ES + EG) + ES / 2, y: stashY + ES / 2 });
      }
      stashRect = { x: sx0, y: stashY, w: sw, h: ES };
      stashLabelBelow = sx0 + sw + 12 + 66 > w - 8;
      hintBottom = stashY + ES + (stashLabelBelow ? 22 : 0);
    }
    return {
      collectors: collectors,
      collectorSlot: collectorSlot,
      extraSlot: extraSlot,
      extrasRect: { x: ex0, y: ey0, w: ew, h: ES },
      labelBelow: labelBelow,
      stashSlot: stashSlot,
      stashRect: stashRect,
      stashLabelBelow: stashLabelBelow,
      stashY: stashY,
      bottom: bottom,
      hintBottom: hintBottom
    };
  }

  function flightTarget(s, f) {
    const L = layout(s.vp);
    if (f.kind === 'collector') {
      const slots = L.collectorSlot[f.ci] || L.collectorSlot[0];
      return slots[Math.min(f.slot | 0, COLLECTOR_SLOTS - 1)];
    }
    return L.extraSlot[Math.max(0, Math.min(f.ei | 0, EXTRA_SLOTS - 1))];
  }

  /* ---------- 屏幕层：采集器 / 采集槽 / 飞行钉子 / 提示 ---------- */

  function drawSlot(ctx, x, y, r, cardColor, token) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, NF.TAU);
    ctx.fillStyle = 'rgba(8,6,4,.6)';
    ctx.fill();
    if (!token) {
      ctx.strokeStyle = NF.rgba(cardColor, .7);
      ctx.lineWidth = 1.4;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, NF.TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      ctx.strokeStyle = 'rgba(255,255,255,.16)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, NF.TAU);
      ctx.stroke();
      const k = token.popT > 0 ? token.popT / 0.2 : 0;
      const sc = 1 + 0.2 * k;
      ctx.scale(sc, sc);
      R.drawNail(ctx, { x: 0, y: 0, r: r * 0.92, color: token.color }, 1, {});
    }
    ctx.restore();
  }

  function drawExtraSlot(ctx, x, y, half, token, shakeK) {
    const sz = half * 2;
    ctx.save();
    ctx.translate(x, y);
    NF.roundRect(ctx, -half, -half, sz, sz, 11);
    ctx.fillStyle = 'rgba(24,18,13,.86)';
    ctx.fill();
    if (!token) {
      ctx.strokeStyle = shakeK > 0
        ? 'rgba(226,96,74,' + (0.45 + 0.45 * shakeK).toFixed(3) + ')'
        : 'rgba(255,255,255,.15)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 4]);
      NF.roundRect(ctx, -half + 0.7, -half + 0.7, sz - 1.4, sz - 1.4, 10.5);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      ctx.strokeStyle = 'rgba(255,255,255,.16)';
      ctx.lineWidth = 1.2;
      NF.roundRect(ctx, -half + 0.6, -half + 0.6, sz - 1.2, sz - 1.2, 10.5);
      ctx.stroke();
      ctx.fillStyle = NF.rgba(token.color, .14);
      NF.roundRect(ctx, -half + 3, -half + 3, sz - 6, sz - 6, 8);
      ctx.fill();
      const k = token.popT > 0 ? token.popT / 0.2 : 0;
      const sc = 1 + 0.22 * k;
      ctx.scale(sc, sc);
      R.drawNail(ctx, { x: 0, y: 0, r: 15, color: token.color }, 1, {});
    }
    ctx.restore();
  }

  function drawCollection(ctx, s, vp) {
    const L = layout(vp, s.stash ? s.stash.nails.length : 0);
    const shake = s.shakeT > 0 ? Math.sin(s.shakeT * 0.075) * 5 * (s.shakeT / 420) : 0;

    /* 两个采集器 */
    for (let ci = 0; ci < s.collectors.length; ci++) {
      const c = s.collectors[ci];
      const box = L.collectors[ci];
      let scale = 1;
      let alpha = 1;
      if (c.phase === 'out') {
        const k = NF.clamp(c.animT / OUT_MS, 0, 1);
        scale = 1 + 0.07 * Math.sin(Math.PI * Math.min(1, k * 1.6)) - 0.3 * k * k;
        alpha = 1 - k * k;
      } else if (c.phase === 'in') {
        const k = NF.clamp(c.animT / IN_MS, 0, 1);
        const e = 1 - Math.pow(1 - k, 3);
        scale = 0.7 + 0.3 * e + 0.045 * Math.sin(Math.PI * k);
        alpha = Math.min(1, k * 1.8);
      }
      if (alpha <= 0.01) continue;

      const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.translate(-cx, -cy);

      /* 卡片底 */
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,.5)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = 'rgba(25,19,13,.9)';
      NF.roundRect(ctx, box.x, box.y, box.w, box.h, 17);
      ctx.fill();
      ctx.restore();

      /* 色晕 */
      const gg = ctx.createLinearGradient(box.x, box.y, box.x, box.y + box.h);
      gg.addColorStop(0, NF.rgba(c.color, .26));
      gg.addColorStop(1, NF.rgba(c.color, .05));
      ctx.fillStyle = gg;
      NF.roundRect(ctx, box.x + 2.5, box.y + 2.5, box.w - 5, box.h - 5, 15);
      ctx.fill();

      /* 彩色描边 */
      ctx.save();
      ctx.shadowColor = NF.rgba(c.color, .8);
      ctx.shadowBlur = 12;
      ctx.strokeStyle = c.color;
      ctx.lineWidth = 2.2;
      NF.roundRect(ctx, box.x + 1.2, box.y + 1.2, box.w - 2.4, box.h - 2.4, 15.8);
      ctx.stroke();
      ctx.restore();

      /* 三个槽位 */
      for (let si = 0; si < COLLECTOR_SLOTS; si++) {
        const p = L.collectorSlot[ci][si];
        drawSlot(ctx, p.x, p.y, 15, c.color, c.slots[si] || null);
      }
      ctx.restore();
    }

    /* 五个额外采集槽 */
    ctx.save();
    ctx.translate(shake, 0);
    for (let ei = 0; ei < EXTRA_SLOTS; ei++) {
      const p = L.extraSlot[ei];
      drawExtraSlot(ctx, p.x, p.y, 20, s.extras[ei], s.shakeT > 0 ? s.shakeT / 420 : 0);
    }
    ctx.restore();

    /* 额外槽标签 */
    const er = L.extrasRect;
    ctx.save();
    ctx.font = '600 10.5px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const full = s.extras.every(t => !!t);
    ctx.fillStyle = full ? '#f0a08d' : 'rgba(214,196,170,.55)';
    const label = '额外采集槽 ' + s.extras.filter(Boolean).length + '/' + EXTRA_SLOTS;
    if (!L.labelBelow) {
      ctx.textAlign = 'left';
      ctx.fillText(label, er.x + er.w + 12, er.y + er.h / 2);
    } else {
      ctx.textAlign = 'center';
      ctx.fillText(label, vp.w / 2, er.y + er.h + 11);
    }
    ctx.restore();

    /* 配置了采集器规则时：在额外采集槽左侧显示当前阶段（阶段 k/总阶段数） */
    if (ctlRules().length) {
      const act = activeStage(s);
      if (act && er.x >= 66) {
        ctx.save();
        ctx.font = '600 10.5px "PingFang SC","Microsoft YaHei",sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(214,196,170,.55)';
        ctx.fillText('阶段 ' + act.stage + '/' + Math.max(1, s.stages.length), er.x - 12, er.y + er.h / 2);
        ctx.restore();
      }
    }

    /* 暂存额外槽（使用「清理额外槽」道具后出现的新一排额外插槽）：槽数 = 钉子数，整排居中；
     * 刚出现后的 STASH_IN_MS 内，钉子从原额外槽的位置沿弧线滑进暂存槽（落位后弹入）；
     * 之后每有一枚飞进同色采集器，暂存槽就少一格，全部飞走后整排消失 */
    if (s.stash && s.stash.nails.length) {
      const st = s.stash;
      const n = st.nails.length;
      const intro = !s.ended && st.t < STASH_IN_MS;
      const ik = intro ? NF.clamp(st.t / STASH_IN_MS, 0, 1) : 1;
      const ie = 1 - Math.pow(1 - ik, 3);
      for (let i = 0; i < n; i++) {
        const p = L.stashSlot[i];
        const token = st.nails[i];
        if (intro) {
          drawExtraSlot(ctx, p.x, p.y, 20, null, 0);
          const fp = L.extraSlot[Math.max(0, Math.min(EXTRA_SLOTS - 1, token.from | 0))];
          const x = fp.x + (p.x - fp.x) * ie;
          const y = fp.y + (p.y - fp.y) * ie - Math.sin(Math.PI * ik) * 14;
          ctx.save();
          ctx.shadowColor = NF.rgba(token.color, .65);
          ctx.shadowBlur = 12;
          R.drawNail(ctx, { x: x, y: y, r: 15, color: token.color }, 1, {});
          ctx.restore();
        } else {
          drawExtraSlot(ctx, p.x, p.y, 20, token, 0);
        }
      }
      /* 暂存槽标签 */
      const sr = L.stashRect;
      ctx.save();
      ctx.font = '600 10.5px "PingFang SC","Microsoft YaHei",sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(214,196,170,.55)';
      const slabel = '暂存额外槽 ' + n;
      if (!L.stashLabelBelow) {
        ctx.textAlign = 'left';
        ctx.fillText(slabel, sr.x + sr.w + 12, sr.y + sr.h / 2);
      } else {
        ctx.textAlign = 'center';
        ctx.fillText(slabel, vp.w / 2, sr.y + sr.h + 11);
      }
      ctx.restore();
    }

    /* 飞行中的钉子 */
    for (const f of s.flights) {
      const k = NF.clamp(f.t / f.dur, 0, 1);
      const e = 1 - Math.pow(1 - k, 3);
      const x = f.x0 + (f.x1 - f.x0) * e;
      const y = f.y0 + (f.y1 - f.y0) * e - Math.sin(Math.PI * k) * f.arc;
      ctx.save();
      ctx.shadowColor = NF.rgba(f.color, .65);
      ctx.shadowBlur = 12;
      const r = NF.clamp(15.5 - 3.5 * k, 11.5, 15.5);
      R.drawNail(ctx, { x: x, y: y, r: r, color: f.color }, 1, {});
      ctx.restore();
    }

    /* 提示条 */
    if (s.hint) {
      const h = s.hint;
      const fadeIn = Math.min(1, h.t / 130 + 0.25);
      const fadeOut = h.t > h.dur - 260 ? Math.max(0, (h.dur - h.t) / 260) : 1;
      ctx.save();
      ctx.globalAlpha = Math.min(1, fadeIn * fadeOut);
      R.chip(ctx, vp.w / 2, L.hintBottom + 24, h.text, {
        align: 'center', h: 24, padX: 12, radius: 12,
        bg: h.warn ? 'rgba(158,58,42,.95)' : 'rgba(30,23,16,.93)',
        fg: '#fff3e4',
        border: h.warn ? 'rgba(255,180,160,.4)' : 'rgba(255,255,255,.16)',
        shadow: true
      });
      ctx.restore();
    }
  }

  /* ---------- 渲染 ---------- */

  Play.render = function (ctx, view, vp) {
    const s = Play.state;
    if (!s) return;
    const level = Play.level;
    s.view = view;
    s.vp = vp;

    R.applyWorld(ctx, view);
    R.drawBoard(ctx, level, view.scale, { grid: false });
    R.drawClearZone(ctx, level, view.scale, { playing: true });

    /* 纸面、回收线和界面固定正立；只有圆形底板（最底层）和它上面的平台 / 木板 / 钉子绕棋盘中心转 turn.angle */
    const maxLayer = maxLayerOf(level);
    const lvView = layerView(s);
    const a = turnOf(s);
    const pcx = level.width / 2, pcy = level.height / 2;
    const plateR = Play.plateRadius();
    ctx.save();
    if (a) {
      ctx.translate(pcx, pcy);
      ctx.rotate(a);
      ctx.translate(-pcx, -pcy);
    }
    /* 最底层：圆形底板（按住底板滑动可旋转上面的平台 / 木板 / 钉子） */
    R.drawBasePlate(ctx, { x: pcx, y: pcy, r: plateR, active: !!s.plateActive }, view.scale);

    /* 按图层从低到高叠放：每层依次画 平台 → 木板 → 钉子。
     * 上层木板和钉子会自然遮挡下层；半透明木板可透视下层内容。
     * 图层可见窗口：从上到下只正常显示 4 个还有钉子的层，第 5 个这样的层画成灰色剪影，再往下的层隐藏不画
     *（隐藏层仍留在物理世界里，只是不显示、不可点；被清空层的残留木板等没有钉子的层始终正常绘制）。 */
    for (let li = 0; li <= maxLayer; li++) {
      if (lvView.hidden[li]) continue;
      if (lvView.silhouette === li) {
        /* 灰色剪影层：只示意形状，不画颜色和细节，也不能点击 */
        for (const an of s.anchors) {
          if ((an.data.layer || 0) === li) R.drawAnchorSilhouette(ctx, an.data, view.scale);
        }
        for (const p of s.planks) {
          if ((p.data.layer || 0) === li) R.drawPlankSilhouette(ctx, plankVisual(p), view.scale);
        }
        for (const ns of s.nails) {
          if (ns.removed || (ns.data.layer || 0) !== li) continue;
          const pos = currentNailPos(ns);
          R.drawNailSilhouette(ctx, { x: pos.x, y: pos.y, r: ns.r }, view.scale);
        }
        continue;
      }
      for (const an of s.anchors) {
        if ((an.data.layer || 0) === li) R.drawAnchor(ctx, an.data, view.scale, {});
      }
      for (const p of s.planks) {
        if ((p.data.layer || 0) === li) R.drawPlank(ctx, plankVisual(p), view.scale, {});
      }
      for (const ns of s.nails) {
        if (ns.removed || (ns.data.layer || 0) !== li) continue;
        const pos = currentNailPos(ns);
        R.drawNail(ctx, { x: pos.x, y: pos.y, r: ns.r, color: ns.color }, view.scale, {
          hover: s.hoverId === ns.data.id
        });
      }
    }
    ctx.restore();

    R.restore(ctx);

    /* 屏幕层 */
    /* 底板提示 / 当前角度（正立绘制在底板下沿内侧，不跟着底板转）：未拖动时提示操作，旋转中显示实时角度 */
    if (plateR > 0) {
      const sp = R.worldToScreen(pcx, pcy + plateR - 50, view);
      if (sp.y > -40 && sp.y < vp.h + 40) {
        let deg = Math.round(a * 180 / Math.PI);
        if (deg === 0) deg = 0;   /* 去掉 -0 */
        const label = s.plateActive ? ('旋转中 ' + (deg > 0 ? '+' : '') + deg + '°') : '按住底板滑动旋转';
        R.chip(ctx, sp.x, sp.y, label, {
          align: 'center', h: 22, padX: 11, radius: 11,
          bg: s.plateActive ? 'rgba(242,160,61,.94)' : 'rgba(84,60,38,.50)',
          fg: s.plateActive ? '#2c1a06' : '#fff3e4',
          border: s.plateActive ? 'rgba(255,220,160,.55)' : 'rgba(255,255,255,.14)'
        });
      }
    }
    R.clearLineChip(ctx, level, view, { playing: true, vw: vp.w, vh: vp.h });
    drawCollection(ctx, s, vp);

    if (s.ended && !s.failed && !s.confettiSpawned) {
      s.confettiSpawned = true;
      spawnConfetti(s, vp);
    }
    drawConfetti(ctx, s, vp);
  };

  function spawnConfetti(s, vp) {
    const colors = ['#f2a03d', '#ffcf85', '#8fa37e', '#d97763', '#f3ead9', '#d2a24c'];
    for (let i = 0; i < 110; i++) {
      s.confetti.push({
        x: vp.w / 2 + rand(-80, 80),
        y: vp.h * 0.44 + rand(-20, 20),
        vx: rand(-340, 340),
        vy: rand(-620, -180),
        rot: rand(0, NF.TAU),
        vr: rand(-10, 10),
        w: rand(5, 10),
        h: rand(3, 6),
        color: colors[(Math.random() * colors.length) | 0],
        t: 0,
        life: rand(1.5, 2.5)
      });
    }
  }

  function drawConfetti(ctx, s, vp) {
    if (!s.confetti.length) return;
    ctx.save();
    for (const c of s.confetti) {
      const k = 1 - c.t / c.life;
      ctx.globalAlpha = Math.max(0, Math.min(1, k * 1.8));
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.fillStyle = c.color;
      ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
      ctx.restore();
    }
    ctx.restore();
  }

  /* ---------- 道具（每局各 1 次，重置后恢复） ---------- */

  /* 重排盘上钉子的颜色（「随机颜色」道具）。
   * 仍然保证「每色 3 枚一组」：base 是盘外已经确定的各色钉子数（采集器槽里 / 额外槽里 / 暂存额外槽里 / 飞行中 / 暂存），
   * 每种颜色还差几枚凑成 3 的倍数，就优先从盘上钉子（所在阶段颜色池包含该颜色）里随机挑出补上；
   * 剩下的钉子再按阶段从前往后用 stream 方式 3 枚一组随机分配。有颜色数量限制时只用所在阶段的颜色池。
   * 空槽采集器当前的颜色会优先排进一组 3 枚（避免重排后盘上一种采集器颜色都没有、整局卡死）；
   * 最后再把「重排后场上一种剩余钉子都没有」的采集器换成场上还有的颜色。 */
  function rebindDeadCollectors(s) {
    const rem = remainingColorCounts(s);
    for (const c of s.collectors) {
      if (c.phase === 'out' || !c.color) continue;
      if ((rem[c.color] || 0) > 0 || c.slots.length > 0) continue;
      const other = c === s.collectors[0] ? s.collectors[1] : s.collectors[0];
      let cands = Object.keys(rem).filter(function (col) { return rem[col] > 0; });
      if (cands.length > 1 && other && other.color && cands.indexOf(other.color) >= 0) {
        const noOther = cands.filter(function (col) { return col !== other.color; });
        if (noOther.length) cands = noOther;
      }
      if (cands.length) c.color = cands[(Math.random() * cands.length) | 0];
    }
  }
  function rerollBoardColors(s, base) {
    const board = [];
    for (const ns of s.nails) if (!ns.removed) board.push(ns);
    if (!board.length) return false;
    /* 1) 盘上钉子全部先清成未定色 */
    for (let i = 0; i < board.length; i++) {
      board[i].color = null;
      board[i].stage = stageOfNail(s, board[i]);
    }
    /* 2) 每种颜色还差几枚凑成 3 的倍数：优先补上 */
    const needs = [];
    for (let i = 0; i < NF.NAIL_COLORS.length; i++) {
      const c = NF.NAIL_COLORS[i];
      const need = (COLLECTOR_SLOTS - ((base[c] || 0) % COLLECTOR_SLOTS)) % COLLECTOR_SLOTS;
      if (need > 0) needs.push({ color: c, need: need });
    }
    shuffleArr(needs);
    for (let ni = 0; ni < needs.length; ni++) {
      const nd = needs[ni];
      const cands = [];
      for (let i = 0; i < board.length; i++) {
        const ns = board[i];
        if (ns.color !== null) continue;
        if (poolFor(s, ns.stage).indexOf(nd.color) >= 0) cands.push(ns);
      }
      shuffleArr(cands);
      const take = Math.min(nd.need, cands.length);
      for (let i = 0; i < take; i++) cands[i].color = nd.color;
    }
    /* 3) 剩下的钉子按阶段从前往后 stream 分色（3 枚一组）；
     *    先尽量把「空槽采集器」当前的颜色各排进一组 3 枚 */
    const prefer = [];
    for (const c of s.collectors) {
      if (c.phase === 'out' || !c.color) continue;
      if (c.slots.length > 0) continue;                /* 槽里有同色钉子时 base 已计数 → 上面的 needs 会补齐 */
      if (prefer.indexOf(c.color) >= 0) continue;
      if (board.some(function (ns) { return ns.color === c.color; })) continue;
      prefer.push(c.color);
    }
    const stream = [];
    for (let st = 1; st <= s.stages.length; st++) {
      for (let i = 0; i < board.length; i++) {
        if (board[i].color === null && board[i].stage === st) stream.push(board[i]);
      }
    }
    tripleColorStream(s, stream, prefer);
    /* 兜底：万一有钉子既没被补色也没进 stream（不应发生），给一个所在阶段的随机色 */
    for (let i = 0; i < board.length; i++) {
      if (board[i].color === null) board[i].color = pickFromPool(poolFor(s, board[i].stage), null);
    }
    /* 兜底：重排后仍然没有任何剩余钉子的采集器颜色（颜色池受限 / 剩余组数不够 / 只剩零头）→ 换成一个场上还有的颜色，
     * 保证「采集器颜色 ⊆ 场上剩余颜色的颜色」，每一步都有钉可收 */
    rebindDeadCollectors(s);
    return true;
  }

  /* 道具①：把盘上剩下的钉子颜色全部随机重排一遍 */
  function toolReroll(s) {
    /* 统计场上还没收完的各色钉子数（不含盘上的钉子） */
    const base = {};
    const addBase = function (color, n) { if (color) base[color] = (base[color] || 0) + (n || 1); };
    for (const c of s.collectors) {
      if (c.phase === 'out') continue;            /* 已集满、正在消失的 3 枚算作已消除 */
      for (const t of c.slots) addBase(t.color, 1);
    }
    for (const t of s.extras) if (t) addBase(t.color, 1);
    if (s.stash) for (const t of s.stash.nails) addBase(t.color, 1);
    for (const f of s.flights) addBase(f.color, 1);
    for (const t of s.pending) addBase(t.color, 1);
    return rerollBoardColors(s, base);
  }

  /* 道具②：把 5 个额外采集槽里的钉子原样移到下方新出现的「暂存额外槽」（最多 5 格），不消除任何钉子。
   * - 原额外采集槽立刻清空，之后新取的异色钉子照常放进原来的 5 格额外槽；
   * - 暂存额外槽的槽数 = 里面钉子的枚数（移入几枚就出现几格，最多 5 格），整排居中画在原额外槽下方；
   * - 暂存槽里的钉子只进不出：等上方出现同色采集器时自动飞进去（照常占槽，凑满 3 枚就消掉并刷新颜色）；
   *   每飞走一枚，暂存槽就少一格，全部飞走后整排消失，只剩原本的 5 格额外采集槽；
   * - 钉子只是换了位置，没有增减，所以「每色 3 枚一组」的数量不变，不需要清零头 / 重排盘上颜色；
   * - 正在飞往额外槽的钉子不归这个道具管：额外槽清空后它们照常落进原来的额外槽。
   * 返回 false（不消耗）的条件：额外槽里一枚钉子都没有。 */
  function toolClearExtras(s) {
    const moved = [];
    for (let i = 0; i < s.extras.length; i++) {
      const t = s.extras[i];
      if (!t) continue;
      moved.push({ color: t.color, popT: 0, from: i });
      s.extras[i] = null;
    }
    if (!moved.length) return false;
    s.shakeT = 0;
    if (s.stash && s.stash.nails.length) {
      /* 防御：道具每局只有 1 次，正常不会走到这里；若已有暂存槽就把钉子并进去（保持每格一枚） */
      for (const t of moved) {
        t.from = -1;
        s.stash.nails.push(t);
      }
    } else {
      s.stash = { nails: moved, t: 0 };
    }
    s.clearInfo = { moved: moved.length };
    flushPending(s);
    return true;
  }

  /* 道具③：把盘上钉子的钉帽缩小到原来的 1/2（只影响显示、点击范围和遮挡判定；
   * 钉子与木板之间的固定关系不变，木板不会因为钉帽变小而松开）。
   * 效果只维持到下一枚钉子离开棋盘：取走任意一枚钉子后其余钉子恢复原大小（expireShrink）。 */
  function toolShrink(s) {
    let any = false;
    for (const ns of s.nails) {
      if (ns.removed) continue;
      ns.r = ns.r0 * 0.5;
      any = true;
    }
    if (!any) return false;
    s.nailShrink = true;
    return true;
  }

  const TOOL_NAMES = { reroll: '随机颜色', clear: '清理额外槽', shrink: '钉子缩小' };
  Play.tools = function () {
    const s = Play.state;
    if (!s) return null;
    return {
      reroll: s.tools.reroll, clear: s.tools.clear, shrink: s.tools.shrink,
      shrinkActive: !!s.nailShrink, ended: !!s.ended
    };
  };
  Play.useTool = function (id) {
    const s = Play.state;
    if (!s || !s.tools) return { ok: false, msg: '当前不在试玩中' };
    if (s.ended) return { ok: false, msg: '本局已经结束，重置后再用道具' };
    if (!Object.prototype.hasOwnProperty.call(s.tools, id)) return { ok: false, msg: '未知道具' };
    if (s.tools[id] <= 0) return { ok: false, msg: '「' + (TOOL_NAMES[id] || id) + '」本局已经用过了' };
    let ok = false, msg = '', hint = '';
    if (id === 'reroll') {
      ok = toolReroll(s);
      msg = ok ? '道具：盘上钉子的颜色已全部随机重排' : '盘上已经没有钉子可以重排颜色了';
      hint = msg;
    } else if (id === 'clear') {
      ok = toolClearExtras(s);
      if (ok) {
        const n = (s.clearInfo && s.clearInfo.moved) || 0;
        msg = '道具：额外采集槽里的 ' + n + ' 枚钉子已移到新出现的暂存额外槽（上方出现同色采集器时会自动飞进去）';
        hint = '道具：' + n + ' 枚钉子移到了暂存额外槽（同色采集器出现时自动飞入）';
      } else {
        msg = '额外采集槽里没有钉子';
      }
    } else if (id === 'shrink') {
      ok = toolShrink(s);
      msg = ok ? '道具：钉子已缩小为原来的 1/2（取走下一枚钉子后恢复）' : '盘上已经没有钉子可以缩小了';
      hint = ok ? '道具：钉子已缩小为原来的 1/2（拔掉下一枚钉子后恢复原大小）' : msg;
    }
    if (ok) {
      s.tools[id] -= 1;
      showHint(s, hint || msg, false, 2100);
    }
    return { ok: ok, msg: msg };
  };

  Play.layout = layout;
  /* 采集器控制器：供调试 / 自动化验证查询当前阶段与各色数量 */
  Play.controller = {
    stagesOf: ctlStages,
    activeStage: activeStage,
    counts: stageColorCounts,
    brief: countsBrief,
    colorName: colorName,
    nextColor: nextCollectorColor,
    rules: ctlRules,
    poolFor: poolFor,
    limitFor: function (stage) { return NF.collectorColorLimitFor(Play.level, stage); },
    nailCovered: nailCovered,
    layerView: layerView,
    aliveStages: aliveStages,
    plankLayerColors: function () { return Play.state ? Play.state.plankLayerColors : {}; },
    turnAngle: Play.turnAngle,
    setTurn: Play.setTurn,
    rotateTurn: Play.rotateTurn,
    plateRadius: Play.plateRadius,
    canTurn: Play.canTurn,
    tools: Play.tools,
    useTool: Play.useTool
  };
  NF.Play = Play;
})();
