// 画面に出す文字。日本語と英語で同じ見出しを持つ。
// 最初の言語は index.html の先頭で決め、<html lang> に入れてある。

export const TEXT = {
  ja: {
    pageTitle: '轍 WADACHI — 砂丘オフロード',
    noWebgl: 'WebGL 2 を初期化できませんでした。別のブラウザで開いてください。',
    // タイトル
    lead: '走った跡が、そのまま地形になる。2 周目に待っているのは、自分が掘った砂丘だ。',
    rally: 'ラリーを始める',
    free: '自由に走る',
    best: (t) => `ベストタイム ${t}`,
    language: '言語',
    renderer: '描き方',
    mesh: 'ポリゴン版',
    shader: 'シェーダー版',
    split: '左右に並べる',
    meshNote: '3D モデルを組み立てて描く、ゲームで一般的な方法',
    shaderNote: '3D モデルを使わず、車も砂丘も数式だけで描く方法',
    splitNote: '同じ走行を 2 つの方法で同時に描く。中央の線は動かせる',
    keyArrows: 'W A S D / 矢印',
    keyDrive: '走る・曲がる',
    keyHand: 'サイドブレーキ',
    keyPressure: '空気圧を下げる・上げる',
    keyTc: 'TC・デフロック',
    keyView: 'カメラ・砂の可視化',
    keyRender: '描き方を切り替えて見比べる',
    keyOther: '車を起こす・物理ラボ・一時停止',
    // 読み上げ用の名前
    canvas: '砂丘の走行画面',
    canvasShader: '砂丘の走行画面(シェーダー版)',
    divider: '左右の境目',
    close: '閉じる',
    // 計器
    section: '後輪の断面',
    moved: (v) => `動かした砂 ${v} m³`,
    diffLock: 'デフロック',
    airborne: '浮',
    penalty: (s) => `うち復帰 +${s}秒`,
    lap: (a, b) => `${a}/${b} 周`,
    // 物理ラボ
    lab: '物理ラボ',
    repose: '安息角',
    moisture: '湿り気',
    wind: '風',
    pressure: '空気圧',
    view: '表示',
    view0: '砂',
    view1: '締まり',
    view2: '斜度',
    view3: '流動',
    legend0: '',
    legend1: '左: ふかふか / 右: 固く締まった砂',
    legend2: '左: 平ら / 右: 安息角(崩れる寸前)',
    legend3: '左: 静止 / 右: いま流れている砂',
    time: '時刻',
    dawn: '朝',
    noon: '昼',
    dusk: '夕',
    resetSand: '砂丘を元に戻す',
    // 一時停止と結果
    paused: '一時停止',
    resume: '走行に戻る',
    toTitle: 'タイトルへ',
    again: 'もう一度走る',
    gold: '金メダル',
    silver: '銀メダル',
    bronze: '銅メダル',
    finished: '完走',
    bestTime: 'ベストタイム',
    newBest: '更新',
    recoveryPenalty: '復帰ペナルティ',
    none: 'なし',
    seconds: (v) => `${v} 秒`,
    topSpeed: '最高速度',
    longestJump: '最長ジャンプ',
    sandMoved: '動かした砂',
    // 走行中のお知らせ
    sandReset: '砂丘を元に戻した',
    camera: (name) => `カメラ: ${name}`,
    chase: '追従',
    far: '遠景',
    tyre: 'タイヤ',
    bonnet: 'ボンネット',
    aerial: '上空',
    showing: (name) => `表示: ${name}`,
    viewMeshOnly: '砂の可視化はポリゴン版だけで見られる(B で切り替え)',
    tcOn: 'TC 入: 空転を抑える',
    tcOff: 'TC 切: 踏みすぎると掘れる',
    lockOn: 'デフロック 入: 曲がりにくいが抜け出しやすい',
    lockOff: 'デフロック 切',
    muted: '消音',
    unmuted: '音を出す',
    meshName: 'ポリゴン版(3D モデルで描く)',
    shaderName: 'シェーダー版(数式だけで描く)',
    splitName: '左: ポリゴン版 / 右: シェーダー版',
    preparing: 'シェーダーを準備しています',
    shaderFailed: 'この環境ではシェーダー版を表示できない',
    freeHint: '時間制限なし。物理ラボで砂の性質を変えられる',
    recovered: '車を起こした(+5秒)',
    start: 'スタート',
    outside: 'コースの外に出た。引き返さないと戻される',
    rollover: 'R で車を起こす',
    stuck: '埋まった。後退するか、Q で空気圧を下げる。R で復帰',
    lastLap: '最終周。1 周目の轍が残っている',
    passed: (n) => `WP ${n} 通過`,
  },
  en: {
    pageTitle: 'WADACHI — Dune Off-Road',
    noWebgl: 'Could not start WebGL 2. Please try another browser.',
    lead: 'Your tracks become the terrain. On lap two, you face the dunes you dug.',
    rally: 'Start rally',
    free: 'Free drive',
    best: (t) => `Best time ${t}`,
    language: 'Language',
    renderer: 'Renderer',
    mesh: 'Polygon',
    shader: 'Shader',
    split: 'Side by side',
    meshNote: 'Built from 3D models, the way most games are drawn',
    shaderNote: 'No 3D models: car and dunes are drawn from formulas alone',
    splitNote: 'The same drive drawn both ways. Drag the centre line',
    keyArrows: 'W A S D / arrows',
    keyDrive: 'Drive and steer',
    keyHand: 'Handbrake',
    keyPressure: 'Lower / raise tyre pressure',
    keyTc: 'Traction control / diff lock',
    keyView: 'Camera / sand view',
    keyRender: 'Switch renderer to compare',
    keyOther: 'Recover car / physics lab / pause',
    canvas: 'Dune driving view',
    canvasShader: 'Dune driving view (shader renderer)',
    divider: 'Boundary between left and right',
    close: 'Close',
    section: 'Rear wheel section',
    moved: (v) => `Sand moved ${v} m³`,
    diffLock: 'Diff lock',
    airborne: 'air',
    penalty: (s) => `incl. +${s} s recovery`,
    lap: (a, b) => `Lap ${a}/${b}`,
    lab: 'Physics lab',
    repose: 'Angle of repose',
    moisture: 'Moisture',
    wind: 'Wind',
    pressure: 'Tyre pressure',
    view: 'View',
    view0: 'Sand',
    view1: 'Firm',
    view2: 'Slope',
    view3: 'Flow',
    legend0: '',
    legend1: 'Left: loose / Right: firmly packed',
    legend2: 'Left: flat / Right: about to slide',
    legend3: 'Left: still / Right: flowing now',
    time: 'Time of day',
    dawn: 'Morning',
    noon: 'Noon',
    dusk: 'Evening',
    resetSand: 'Restore the dunes',
    paused: 'Paused',
    resume: 'Resume',
    toTitle: 'Title screen',
    again: 'Drive again',
    gold: 'Gold medal',
    silver: 'Silver medal',
    bronze: 'Bronze medal',
    finished: 'Finished',
    bestTime: 'Best time',
    newBest: 'New best',
    recoveryPenalty: 'Recovery penalty',
    none: 'None',
    seconds: (v) => `${v} s`,
    topSpeed: 'Top speed',
    longestJump: 'Longest jump',
    sandMoved: 'Sand moved',
    sandReset: 'Dunes restored',
    camera: (name) => `Camera: ${name}`,
    chase: 'Chase',
    far: 'Far',
    tyre: 'Tyre',
    bonnet: 'Bonnet',
    aerial: 'Aerial',
    showing: (name) => `View: ${name}`,
    viewMeshOnly: 'Sand view needs the polygon renderer (press B)',
    tcOn: 'TC on: limits wheelspin',
    tcOff: 'TC off: too much throttle digs you in',
    lockOn: 'Diff lock on: turns less, escapes better',
    lockOff: 'Diff lock off',
    muted: 'Sound off',
    unmuted: 'Sound on',
    meshName: 'Polygon renderer (3D models)',
    shaderName: 'Shader renderer (formulas only)',
    splitName: 'Left: polygon / Right: shader',
    preparing: 'Preparing shaders',
    shaderFailed: 'The shader renderer is not available here',
    freeHint: 'No time limit. Change the sand in the physics lab',
    recovered: 'Car recovered (+5 s)',
    start: 'Go',
    outside: 'Off course. Turn back or you will be returned',
    rollover: 'Press R to recover the car',
    stuck: 'Stuck. Reverse, or lower pressure with Q. R recovers',
    lastLap: 'Final lap. Your lap one ruts are still here',
    passed: (n) => `WP ${n} passed`,
  },
};

export const LANGS = Object.keys(TEXT);
const SAVE_KEY = 'wadachi.lang';
let lang = 'ja';

export const getLang = () => lang;

/** 見出しに対応する文字。数値などを埋め込むものは引数を渡す */
export function t(key, ...args) {
  const v = TEXT[lang][key];
  return typeof v === 'function' ? v(...args) : v;
}

/** data-t(中の文字)と data-t-label(読み上げ用の名前)を持つ要素を、いまの言語にする */
export function applyText(root = document) {
  document.documentElement.lang = lang;
  document.title = t('pageTitle');
  for (const el of root.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  for (const el of root.querySelectorAll('[data-t-label]')) el.setAttribute('aria-label', t(el.dataset.tLabel));
  for (const el of root.querySelectorAll('[data-lang]')) {
    el.classList.toggle('on', el.dataset.lang === lang);
    el.setAttribute('aria-pressed', el.dataset.lang === lang);
  }
}

/** save: 利用者が選んだときだけ、次回のために覚える */
export function setLang(next, save = false) {
  if (!TEXT[next]) return;
  lang = next;
  if (save) {
    try { localStorage.setItem(SAVE_KEY, next); } catch { /* 保存できない環境では、この表示の間だけ有効 */ }
    const url = new URL(location.href);
    if (url.searchParams.has('lang')) {
      url.searchParams.set('lang', next);
      history.replaceState(null, '', url);
    }
  }
  applyText();
}
