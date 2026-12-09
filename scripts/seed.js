// Fictional seed data: 120 exhibitors for two badge layouts.
//
// Deliberately includes a same-name pair (two different exhibitors sharing the
// exact name) so the "同名补打" scenario can be exercised. Phone and notes are
// operations-only data and must never reach a credential.
import { Store } from '../src/lib/store.js';

const SURNAMES = ['赵', '钱', '孙', '李', '周', '吴', '郑', '王', '冯', '陈', '褚', '卫', '蒋', '沈', '韩', '杨'];
const GIVEN = ['伟', '芳', '娜', '敏', '静', '丽', '强', '磊', '军', '洋', '勇', '艳', '杰', '娟', '涛', '明', '超', '秀英', '霞', '平'];
const ORGS = [
  '星河科技有限公司', '云启智能', '蓝海数据', '未来象限', '光年半导体',
  '绿洲新能源', '磐石安全', '晨星医疗', '海纳物流', '世纪物联',
  '极光软件', '远航机器人', '清源环保', '天穹通信', '锐界显示',
  '深蓝海洋科技', '万物互联', '启明教育科技', '金石新材料', '飞轮智造',
];
const DEPTS = ['研发部', '市场部', '产品部', '国际业务部', '技术支持部'];

function pick(arr, i) {
  return arr[i % arr.length];
}

// Build a stable, deterministic list of names; introduce exactly one exact
// duplicate pair (index 0 and index 119 share the same name).
function buildNames(n) {
  const names = [];
  for (let i = 0; i < n - 1; i++) {
    const s = pick(SURNAMES, i);
    const g = pick(GIVEN, Math.floor(i / SURNAMES.length));
    names.push(s + g);
  }
  // Reuse the first name for the last exhibitor: the same-name pair.
  names.push(names[0]);
  return names;
}

export function generateExhibitors(count = 120) {
  const names = buildNames(count);
  const exhibitors = [];
  for (let i = 0; i < count; i++) {
    const seq = i + 1;
    const pad = String(seq).padStart(4, '0');
    const org = pick(ORGS, i) + '·' + pick(DEPTS, Math.floor(i / 7));
    exhibitors.push({
      id: `ex_${pad}`,
      name: names[i],
      org,
      exhibitorNo: `EX-${pad}`,
      badgeNo: `EXPO-26-${pad}`,
      phone: `+86-138-0000-${String(1000 + seq).slice(-4)}`,
      notes: `展台 ${pick(['A', 'B', 'C', 'D', 'E'], i)}${(i % 40) + 1}；现场联络人：${names[i]}；${pick(['需双语证件', '需额外挂绳', '现场补办', '跨国展商'], i)}`,
    });
  }
  // The duplicate-name pair is indices 0 and count-1.
  const duplicateName = names[0];
  const duplicatePair = [
    exhibitors[0].badgeNo,
    exhibitors[count - 1].badgeNo,
  ];
  return { exhibitors, duplicateName, duplicatePair };
}

export function seedStore(store, count = 120) {
  if (store.listExhibitors().length > 0) return store;
  const { exhibitors, duplicateName, duplicatePair } = generateExhibitors(count);
  for (const ex of exhibitors) store.addExhibitor(ex);
  store.data.seedMeta = { count, duplicateName, duplicatePair };
  // Register the two shipped layouts as known versions.
  store.addLayout('v1', { def: 'v1', version: 1, label: '经典版 v1', approvedAt: null });
  store.addLayout('v2', { def: 'v2', version: 2, label: '现代版 v2', approvedAt: null });
  store.setCurrentLayout('v1');
  store.event('seed', { count, duplicateName, duplicatePair });
  store.save();
  return store;
}

// CLI: node scripts/seed.js [path]
if (import.meta.url === `file://${process.argv[1]}`) {
  const target = process.argv[2] || 'data/data.json';
  const store = new Store(target);
  seedStore(store);
  console.log(`seeded ${store.listExhibitors().length} exhibitors into ${target}`);
}
