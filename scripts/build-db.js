// Merge the raw source dumps in data/raw into one searchable database: app/data/db.json.
// Entry shape: { id, t: type, n: name, s: subtitle, d: details }
const fs = require('fs');
const path = require('path');

const { RAW_DIR: RAW } = require('./lib/http');
const OUT = process.env.SC_DATA_DIR ? path.join(process.env.SC_DATA_DIR, 'db.json') : path.join(__dirname, '..', 'app', 'data', 'db.json');

const load = (f) => {
  const p = path.join(RAW, f);
  if (!fs.existsSync(p)) {
    console.warn(`missing ${f} — skipped (run its collector)`);
    return null;
  }
  return JSON.parse(fs.readFileSync(p, 'utf8'));
};
const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[“”"'`’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const craft = load('craft.json');
const miner = load('miner.json');
const cstone = load('cstone.json');
const wiki = load('wiki.json');
const ships = load('ships.json');
const market = load('market.json');
const commodities = load('commodities.json');
const factions = load('factions.json');
// scmdb.net: who offers each mission by the game's own contract name (debugName). Used to fill the contractor
// the wiki leaves out; where both have one, they agree on every mission that could be compared.
const scmdbRaw = load('scmdb.json');
const scmdbContracts = scmdbRaw?.contracts || [];
const scmdbByDebug = new Map(scmdbContracts.map((c) => [c.debugName, c]));
const factionLogos = load('faction-logos.json')?.logos || {}; // hand-picked real logos (scripts/faction-logos.json)
const wikiImages = load('images.json')?.images || {};
const rsiPrices = load('rsi-prices.json');
const rsiAddonsRaw = load('rsi-addons.json');
const rsiAddons = rsiAddonsRaw?.addons || [];
const rsiAddonsChecked = rsiAddonsRaw?.fetchedAt?.slice(0, 10);
// Hand-written notes (where players find things, systems): scripts/curated/*.json, shipped with the app.
const CURATED = path.join(__dirname, 'curated');
const curated = (f) => (fs.existsSync(path.join(CURATED, f)) ? JSON.parse(fs.readFileSync(path.join(CURATED, f), 'utf8')) : null);
const tips = curated('tips.json');
const commodityNames = new Set((commodities?.commodities || []).map((c) => norm(c.name)));

// Placeholder text the game files carry where a real value is missing ("<= PLACEHOLDER =>", "[PH] …").
const isJunk = (v) => typeof v === 'string' && /PLACEHOLDER|UNINITIALIZED|^\s*<=|^\s*\[PH\]/i.test(v);
// Contractors the wiki gives as the game's internal names, with what a player calls them; "SENDER NOT FOUND" and
// "N/A" say there is none.
const GIVER_NAMES = {
  NorthRock_Bounty: 'Northrock Service Group',
  HurstonBountyDepartment: 'Hurston Bounty Department',
  CrusaderBountyDepartment: 'Crusader Bounty Department',
  MicroTechBountyDepartment: 'microTech Bounty Department',
  BlacJacBountyDepartment: 'BlacJac Bounty Department',
  MissionGiver_CovalexIndependentContractors: 'Covalex Independent Contractors',
  MissionGiver_LingFamilyHauling: 'Ling Family Hauling',
  MissionGiver_RedWindLinehaul: 'Red Wind Linehaul',
};
const NO_GIVER = /^(sender not found|n\/a)$/i;
const cleanGiver = (v) => {
  const g = clean(v);
  if (typeof g !== 'string') return g;
  return GIVER_NAMES[g.trim()] || (NO_GIVER.test(g.trim()) ? undefined : g);
};
// A localisation token the wiki did not resolve ("~mission(Contractor|BountyFrom)") is no name either.
const clean = (v) => (isJunk(v) || (typeof v === 'string' && /^~mission\(/.test(v)) ? undefined : v);
// Medals come in three conditions; only the Pristine one is worth showing (the others are worn copies).
const isWornMedal = (name) => /\bmedal\b/i.test(name) && /\((worn|damaged)\)\s*$/i.test(name);
// A colour or edition in quotes marks a variant: Parallax "Sunstone" Energy Assault Rifle → Parallax Energy Assault Rifle.
const baseName = (name) => name.replace(/\s*["“][^"”]+["”]\s*/, ' ').replace(/\s+/g, ' ').trim();

// Mission texts keep the game's fill-in tokens ([TargetName], [Location|Address], <EM4>…). In game they
// become the contract's real target and place; here they read as plain words.
const MISSION_TOKENS = [
  [/^(targetname\d*|ambushtarget|target)$/, 'the target'],
  [/^(location\d*|defendlocationwrapperlocation|location\|target)$/, 'the contract location'],
  [/^nearbylocation$/, 'a nearby location'],
  [/^(destination\d*|destination\|target)$/, 'the destination'],
  [/^dropoff\d*$/, 'the drop-off point'],
  [/^pickup\d*$/, 'the pickup point'],
  [/^item\d*$/, 'the item'],
  [/^objects?$/, 'the objects'],
  [/^system$/, 'the system'],
  [/^ship$/, 'the ship'],
  [/^creature$/, 'the creature'],
  [/^contractor$/, 'the contractor'],
  [/^scripamount$/, 'the scrip'],
  [/^approvalcode$/, 'the approval code'],
  [/^(amounttoscan\d*)$/, 'the required number of'],
  [/^missingpersonlist$/, 'the missing people'],
  [/^(hydrogenfuel|qtfuelrate|fuelrate)$/, 'the requested fuel'],
  [/^hint_(\w+)$/, null],
];
function cleanMissionText(text) {
  if (typeof text !== 'string') return text;
  return text
    .replace(/<\/?EM\d*>|<None>|<= ?UNINITIALIZED ?=>/gi, '')
    .replace(/~\w+\(([^)]*)\)/g, 'the requester')
    .replace(/\[([^\]]+)\]/g, (whole, inner) => {
      const parts = inner.toLowerCase().split('|');
      const key = parts.length > 2 ? parts.slice(0, 2).join('|') : parts[0];
      if (parts.includes('serialnumber')) return 'the serial number';
      if (parts.includes('signoff')) return '';
      if (parts[0] === 'contractor' && parts[1]) return 'the details in the contract';
      if (parts.includes('listall')) return 'each listed destination';
      for (const [re, words] of MISSION_TOKENS) {
        const m = re.exec(key) || re.exec(parts[0]);
        if (m) return words ?? m[1].replace(/_/g, ' ').toLowerCase();
      }
      return inner.includes('|') || /^[A-Z][A-Za-z0-9_]+$/.test(inner) ? inner.split('|')[0].replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase() : whole;
    })
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const entries = [];
const add = (e) => { e.id = `${e.t}:${entries.length}`; entries.push(e); return e; };
// cstone dates use the in-game calendar, 930 years ahead of the real one (2956 = 2026).
const realDate = (d) => (d && /^\d{4}-/.test(d) && +d.slice(0, 4) > 2900 ? `${+d.slice(0, 4) - 930}${d.slice(4)}` : d);
const isoDay = (unix) => (unix ? new Date(unix * 1000).toISOString().slice(0, 10) : undefined);

// ---------- Ships (wiki specs + UEX buy/rent prices + cstone shops) ----------
const shipByName = new Map();
for (const s of ships?.ships || []) {
  const e = {
    t: 'ship',
    n: s.name,
    s: [s.manufacturer, s.career, s.role].filter(Boolean).join(' · '),
    d: { ...s, size: s.size === 'undefined' ? null : s.size, buy: [], rent: [], wikiUrl: `https://starcitizen.tools/${encodeURIComponent(s.shortName.replace(/ /g, '_'))}` },
  };
  for (const k of [s.name, s.shortName]) if (!shipByName.has(norm(k))) shipByName.set(norm(k), e);
}
for (const p of ships?.shipBuy || []) shipByName.get(norm(p.name))?.d.buy.push({ where: p.where, price: p.price, verified: isoDay(p.updated), src: 'uex' });
// Wikelo's collection contracts (scripts/collect-wikelo.js): the recipe to bring for each ship he gives. The
// reward is matched to a ship by its full name; failing that, the longest ship name inside it.
const wikeloRaw = load('wikelo.json');
let wikeloShips = 0;
for (const c of wikeloRaw?.contracts || []) {
  if (c.kind !== 'vehicle') continue;
  const names = c.rewards.map((r) => norm(r.name));
  let target = null;
  for (const n of names) if (shipByName.has(n)) { target = shipByName.get(n); break; }
  if (!target) {
    const loose = [...shipByName.keys()].filter((k) => names.some((n) => n.includes(k))).sort((a, z) => z.length - a.length)[0];
    if (loose && /ship|special|wikelo/i.test(c.rewards.map((r) => r.name).join(' '))) target = shipByName.get(loose);
  }
  if (!target || target.t !== 'ship') continue;
  (target.d.wikelo ||= []).push({ name: c.name, reputation: c.reputation, orders: c.orders, rewards: c.rewards });
  wikeloShips++;
}
console.log(`wikelo: ${wikeloShips} ship contracts attached`);
// Ships a patch just put on sale, before UEX and Cornerstone list them (scripts/ship-prices-extra.json): only
// while the ship has no shop price of its own, so their data takes over as soon as it exists.
const shipExtra = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'ship-prices-extra.json'), 'utf8')); } catch { return null; } })();
for (const p of shipExtra?.ships || []) {
  const ship = shipByName.get(norm(p.name));
  if (ship && !ship.d.buy.some((b) => b.src !== 'patch')) ship.d.buy.push({ where: p.where, price: p.price, src: 'patch', patch: shipExtra.version });
}
for (const p of ships?.shipRent || []) shipByName.get(norm(p.name))?.d.rent.push({ where: p.where, price: p.price, verified: isoDay(p.updated), src: 'uex' });

// ---------- Items: cstone (shops) + wiki (metadata) + scminer mining gear, merged by name ----------
const items = new Map();
const itemFor = (name) => {
  const key = norm(name);
  if (!key) return null;
  if (!items.has(key)) items.set(key, { t: 'item', n: name, s: '', d: { shops: [], sources: [] } });
  return items.get(key);
};

for (const c of cstone?.items || []) {
  if (isWornMedal(c.name)) continue;
  const ship = shipByName.get(norm(c.name));
  if (ship) {
    ship.d.cstoneUrl = `https://finder.cstone.space/Search/${c.id}`;
    if (c.shops?.length) ship.d.buy = ship.d.buy.filter((b) => b.src !== 'patch'); // Cornerstone's own shops win
    const known = new Set(ship.d.buy.map((b) => norm(b.where)));
    for (const s of c.shops || []) if (!known.has(norm(s.location))) ship.d.buy.push({ where: s.location, price: s.price, verified: realDate(s.verified), src: 'cstone' });
    continue;
  }
  const it = itemFor(c.name);
  if (!it) continue;
  it.d.sources.push('cstone');
  it.d.cstoneUrl = `https://finder.cstone.space/Search/${c.id}`;
  if (c.category) it.d.category = c.category;
  const attrs = Object.fromEntries(Object.entries(c.attrs || {}).filter(([, v]) => !isJunk(v)));
  if (Object.keys(attrs).length) it.d.attrs = attrs;
  if (c.description) it.d.description = c.description;
  for (const s of c.shops || []) it.d.shops.push({ where: s.location, price: s.price, verified: realDate(s.verified), src: 'cstone' });
}

// Placeholders and raw class names (e.g. "paint_cutlass_black_procyon") are not player-facing items.
const JUNK_WIKI = /^(<=|PLACEHOLDER|\[)|^[a-z0-9]+(_[a-z0-9]+)+$/i;
for (const w of wiki?.items || []) {
  if (!w.name || JUNK_WIKI.test(w.name) || isWornMedal(w.name)) continue;
  const it = itemFor(w.name);
  it.d.sources.push('wiki');
  it.d.wikiUrl = w.url;
  if (w.uuid) it.d.uuid = w.uuid; // game uuid: matches UEX items exactly
  it.d.classification = w.classification;
  it.d.type = [w.type, w.subType].filter(Boolean).join(' / ') || undefined;
  if (clean(w.manufacturer)) it.d.manufacturer = w.manufacturer;
  if (w.weapon) it.d.weapon = w.weapon;
  if (w.size != null) it.d.size = w.size;
  if (w.grade) it.d.grade = w.grade;
  if (w.class) it.d.class = w.class;
  if (w.craftable) it.d.craftable = true;
  if (w.lootable) it.d.lootable = true;
  if (!it.d.description && w.description) it.d.description = w.description;
  for (const s of w.shops || []) it.d.shops.push({ where: [s.name, s.location].filter(Boolean).join(' - '), price: s.price, src: 'wiki' });
}

// UEX terminal prices: only for items that already exist, so commodity rows don't become items.
for (const p of ships?.itemPrices || []) {
  const it = items.get(norm(p.name));
  if (!it) continue;
  it.d.sources.push('uex');
  it.d.shops.push({ where: p.where, price: p.buy, sell: p.sell, verified: isoDay(p.updated), src: 'uex' });
}

const gear = miner?.market ? [...miner.market.miningHeads, ...miner.market.modules, ...miner.market.gadgets] : [];
for (const g of gear) {
  const it = itemFor(g.name);
  it.d.sources.push('scminer');
  it.d.minerUrl = 'https://scminer.rocks/data/' + (g.type === 'Gadget' ? 'gadgets' : 'mining-heads');
  if (!it.d.manufacturer && g.manufacturer) it.d.manufacturer = g.manufacturer;
  if (!it.d.category) it.d.category = g.type || 'Mining Laser';
  const cstoneWhere = new Set(it.d.shops.map((s) => norm(s.where)));
  for (const s of g.shops || []) {
    const where = `${s.systemName} - ${s.shopName}`;
    if (!cstoneWhere.has(norm(where))) it.d.shops.push({ where, price: s.buyPrice, verified: s.updatedAt?.slice(0, 10), src: 'scminer' });
  }
}

// ---------- Who offers a blueprint mission, and what kind it is (wiki) ----------
// sc-craft names a mission by its title, with the game's fill-in tokens ("Defend ~mission(Location)
// From Mercs"); the wiki has each variant, often filled in ("Defend Fuel Tanks From Mercs"). A token
// matches any words. The kind of mission comes from the game's internal name
// ("Battaglia_RecoverItem_VeryHard", "HH_Pyro_…_KillShip").
const MISSION_KINDS = [
  [/Escort(Ships|Convoy)|_Escort$/i, 'Escort'],
  [/Defend|Protect|Guard/i, 'Defense'],
  [/KillShip|MultiKill|Bounty|EliminateSpecific|EliminateBoss|Assassinat|Mercenary/i, 'Bounty hunting'],
  [/Sabotage|Bombing|WaveAttack|EliminateAll|Attack|Assault|BoardShip|Raid|Destroy|Ambush|HeavyCombat/i, 'Attack'],
  [/Patrol/i, 'Patrol'],
  [/RecoverItem|BlackBox|Recovery|Retriev|RecoverEncrypted|DataDownload|CreateUplink/i, 'Recovery'],
  [/FacilityDelve|Delve/i, 'Facility raid'],
  [/Salvage/i, 'Salvage'],
  [/ScanMineRocks|ScanRocks|Rockcracker|Mining|MineRocks/i, 'Mining'],
  [/Courier|Delivery|Haul|AToB|Cargo|ResourceGathering/i, 'Delivery'],
  [/MissingPersons|Investigat/i, 'Investigation'],
  [/KillAnimals|Creature/i, 'Hunting'],
];
const missionKind = (debugName) => MISSION_KINDS.find(([re]) => re.test(debugName || ''))?.[1];
const titleKey = (t) => norm(String(t || '').replace(/~\w+\([^)]*\)|\[[^\]]*\]/g, ' qqslotqq ')).replace(/\s+/g, ' ');
const wikiMissionsByKey = new Map();
for (const m of wiki?.missions || []) {
  const k = titleKey(m.title);
  if (!wikiMissionsByKey.has(k)) wikiMissionsByKey.set(k, []);
  wikiMissionsByKey.get(k).push(m);
}
// A title with fill-in tokens becomes a pattern; the wiki variants it matches are that mission.
function wikiVariants(title) {
  const key = titleKey(title);
  if (wikiMissionsByKey.has(key) && !key.includes('qqslotqq')) return wikiMissionsByKey.get(key);
  const re = new RegExp(`^${key.split('qqslotqq').map((p) => p.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`);
  return [...wikiMissionsByKey].filter(([k]) => re.test(k)).flatMap(([, list]) => list);
}
const uniq = (list) => [...new Set(list.filter(Boolean))];
// sc-craft also names some blueprint sources after the game's own reward tables ("Bp Rewards Xenothreat2 15 06",
// "Cds Combat Heavy Core 01 02 02"), not a mission a player sees. They get no page and no place in the search; a
// blueprint shows them as a reward table, without a link, and the tiers of one table as a single row.
const isRewardTable = (name) => /^(bp|cds)\b|\d{2}\b.*\d{2}|bp rewards?/i.test(String(name || ''));
const rewardTableLabel = (name) => String(name).replace(/^bp rewards?\s+/i, '').replace(/(\s+(\d{1,3}|mr\d+))+$/i, '').replace(/^xenothreat2?$/i, 'XenoThreat').replace(/^redwind$/i, 'Red Wind').trim();
// sc-craft's mission names keep the game's tokens ("Defend ~mission(Objects)"): shown as plain words.
const missionDisplay = (name) => cleanMissionText(String(name || '').replace(/~mission\(([^)]*)\)/g, (_m, inner) => `[${inner}]`));
function missionInfo(title) {
  const variants = wikiVariants(title);
  if (!variants.length) return {};
  return {
    factions: uniq(variants.map((m) => clean(m.faction) || clean(m.giver))),
    kinds: uniq(variants.map((m) => missionKind(m.debugName))),
    systems: uniq(variants.flatMap((m) => m.systems || [])),
  };
}

// ---------- Blueprints (sc-craft.tools) ----------
const bpByName = new Map();
const bpByMission = new Map();
const bpByResource = new Map();
for (const b of craft?.blueprints || []) {
  const e = add({
    t: 'blueprint',
    n: b.name,
    s: b.category,
    d: {
      craftTime: b.craftTime,
      defaultOwned: b.defaultOwned,
      ingredients: b.ingredients,
      itemStats: b.itemStats || undefined,
      missions: (() => {
        const sorted = b.missions.sort((a, z) => z.chance - a.chance);
        const tables = new Map();
        for (const m of sorted) if (isRewardTable(m.name)) { const label = rewardTableLabel(m.name); tables.set(label, Math.max(tables.get(label) || 0, m.chance)); }
        return [
          ...sorted.filter((m) => !isRewardTable(m.name)).map((m) => ({ ...m, name: missionDisplay(m.name), ...missionInfo(m.name) })),
          ...[...tables].map(([name, chance]) => ({ name, chance, internal: true })),
        ];
      })(),
      url: `https://sc-craft.tools/?search=${encodeURIComponent(b.name)}`,
    },
  });
  bpByName.set(norm(b.name), e);
  for (const m of b.missions) {
    const k = norm(m.name);
    if (!bpByMission.has(k)) bpByMission.set(k, { name: m.name, bps: [] });
    bpByMission.get(k).bps.push({ name: b.name, chance: m.chance });
  }
  for (const ing of b.ingredients) for (const o of ing.options) {
    const k = norm(o.name);
    if (!bpByResource.has(k)) bpByResource.set(k, new Set());
    bpByResource.get(k).add(b.name);
  }
}

// RSI's Ship Matrix fills components the wiki page leaves out (life support, a radar…); grade and class
// come from the wiki's data for that item. Generic names ("radar", "power plant") are RSI placeholders.
const wikiItemByName = new Map((wiki?.items || []).map((w) => [norm(w.name), w]));
const matrixByName = new Map();
for (const r of ships?.rsiMatrix || []) for (const k of [r.name, `${r.manufacturer} ${r.name}`]) matrixByName.set(norm(k), r);
const GENERIC_PART = /^(radar|power plants?|coolers?|shield generators?|quantum drives?|jump modules?|life support|tbd)$/;
// Remote turrets the pilot takes over (locked to the forward arc) while no gunner sits at them. The wiki
// does not record it, so these come from the ship's own Q&A and guides: ship name → turret mount.
const PILOT_WHEN_UNMANNED = { 'Anvil Paladin': /VariPuck S4/ };
for (const ship of new Set(shipByName.values())) {
  // The game's internal names ("radr_wlop_s03_lephari") are not equipment a player would recognise.
  if (ship.d.loadout) ship.d.loadout = ship.d.loadout.filter((l) => !JUNK_WIKI.test(l.item));
  const slaved = PILOT_WHEN_UNMANNED[ship.n];
  for (const l of slaved ? ship.d.loadout || [] : []) if (l.control === 'remote' && slaved.test(l.mount || '')) l.control = 'remote-pilot';
  const m = matrixByName.get(norm(ship.d.shortName)) || matrixByName.get(norm(ship.n));
  if (!m) continue;
  const have = new Set((ship.d.loadout || []).map((l) => `${l.type}|${norm(l.item)}`));
  for (const c of m.components) {
    if (GENERIC_PART.test(norm(c.name)) || have.has(`${c.type}|${norm(c.name)}`)) continue;
    const w = wikiItemByName.get(norm(c.name));
    for (let i = 0; i < c.count; i++) {
      (ship.d.loadout ||= []).push({ type: c.type, item: c.name, size: c.size ?? w?.size ?? null, grade: w?.grade || null, class: w?.class || null, manufacturer: w?.manufacturer || null, mount: null, src: 'rsi' });
    }
    have.add(`${c.type}|${norm(c.name)}`);
  }
}

// RSI store prices read from the store pages: the standalone listing and its warbond twin.
const rsiByName = new Map((rsiPrices?.prices || []).map((p) => [norm(p.name), p]));
const rsiChecked = rsiPrices?.fetchedAt?.slice(0, 10);
for (const ship of new Set(shipByName.values())) {
  const p = rsiByName.get(norm(ship.n));
  if (p) ship.d.rsi = { usd: p.usd, available: p.available, url: p.url, warbond: p.warbond, checked: rsiChecked };
}
// RSI store add-ons (modules, pods, bodykits, weapon kits): each listing goes to the ships it is for. Its name
// starts with the ship's short name (the longest that fits: "Aurora Mk II Cargo Module" is the Mk II's), or its
// description adds it "to your Alpha Wolf or S-65 Stingray".
const addonName = (n) => String(n || '').replace(/\s*-\s*\d+ Year$/i, '').replace(/\s+-\s+/g, ' ').trim();
const shipShorts = [...new Set(shipByName.values())].map((sh) => ({ sh, key: norm(sh.d.shortName || sh.n) })).filter((x) => x.key);
let addonShips = 0;
for (const a of rsiAddons) {
  const name = norm(addonName(a.name));
  const byName = shipShorts.filter((x) => name.startsWith(`${x.key} `)).sort((p, q) => q.key.length - p.key.length);
  const longest = byName[0]?.key;
  const targets = longest ? byName.filter((x) => x.key === longest) : [];
  if (!targets.length) {
    const your = (String(a.description || '').match(/\bto your ([^.,]+)/i) || [])[1];
    if (your) for (const part of your.split(/\s+or\s+|\s+and\s+/)) {
      const k = norm(part);
      targets.push(...shipShorts.filter((x) => x.key === k || x.key.endsWith(` ${k}`)));
    }
  }
  for (const { sh } of new Set(targets)) {
    (sh.d.addons ||= []).push({ name: addonName(a.name), usd: a.usd, available: a.available, warbond: a.warbond, url: a.url, checked: rsiAddonsChecked });
    addonShips++;
  }
}
console.log(`rsi add-ons: ${rsiAddons.length} listings, ${addonShips} placed on ships`);

for (const ship of new Set(shipByName.values())) {
  // The ship's own page picture, else its base model's (a Wikelo or PYAM Exec edition looks like the base ship).
  const namesOf = (n) => {
    const base = String(n || '').replace(/\s+(Wikelo\b.*|PYAM Exec|\d{4} (BIS|Best In Show)( Edition)?|Best In Show Edition|Alliance|Executive Edition)$/i, '').trim();
    const out = [];
    for (const x of [n, base]) {
      if (!x) continue;
      const noMaker = x.replace(/^(Aegis|Anvil|Aopoa|Argo|Banu|C\.O\.|Consolidated Outland|Crusader|Drake|Esperia|Gatac|Greycat|Kruger|Mirai|MISC|Origin|RSI|Tumbril|Vanduul)\s+/, '');
      for (const y of [x, noMaker]) {
        const noHm6 = y.replace(/^HM6\s+/, '');
        const plain = noHm6.replace(/\s+(Limited|Pirate|Cool Metal Color|Orange Line|Snowland Color|Destroyer)$/i, '').replace(/^Hornet (F7\S*) /, '$1 Hornet ').replace(/^MPUV$/, 'MPUV Tractor'); // renamed in 5.0.0, the wiki page not yet
        out.push(y, noHm6, plain, plain.replace(/(\S+)$/, (w) => w.toUpperCase()));
      }
    }
    return [...new Set(out.filter(Boolean))];
  };
  ship.d.wikiImage = [...namesOf(ship.d.shortName), ...namesOf(ship.n)].map((k) => wikiImages[k]).find(Boolean);
  ship.d.buy.sort((a, z) => (a.price || 0) - (z.price || 0));
  ship.d.rent.sort((a, z) => (a.price || 0) - (z.price || 0));
  add(ship);
}

// UEX player marketplace: every item with a UEX id links to its filtered marketplace page; items
// listed right now also get the approximate asking price. Matched by game uuid, else by name.
// Community notes on where to find things: matched by exact name, or by the base name for variants.
const tipsByName = new Map((tips?.tips || []).flatMap((t) => t.names.map((n) => [norm(n), t])));
const tipFor = (name) => {
  const t = tipsByName.get(norm(name)) || tipsByName.get(norm(baseName(name)));
  return t ? t.notes : undefined;
};
// UEX sometimes lists one game item twice: an older entry without the game uuid, spelled a little
// differently ("Torrent Compensator 2"), and a newer one with it ("Torrent Compensator2"). Players may
// list under either, so all entries whose names match once spaces are ignored count as the same item.
const flat = (s) => norm(s).replace(/ /g, '');
const uexByUuid = new Map();
const uexByFlatName = new Map();
for (const u of market?.items || []) {
  if (u.uuid) uexByUuid.set(u.uuid, u);
  const k = flat(u.name);
  if (!uexByFlatName.has(k)) uexByFlatName.set(k, []);
  uexByFlatName.get(k).push(u);
}
// The entry to use for an item: the one with the most open sell offers, else the uuid match, else the
// first name match. Its id is what the marketplace link opens.
function uexFor(it) {
  const byUuid = it.d.uuid && uexByUuid.get(it.d.uuid);
  const candidates = [...new Set([byUuid, ...(uexByFlatName.get(flat(it.n)) || []), ...(byUuid ? uexByFlatName.get(flat(byUuid.name)) || [] : [])].filter(Boolean))];
  const listed = candidates.filter((u) => market.market[u.id]).sort((a, z) => market.market[z.id].sellCount - market.market[a.id].sellCount);
  return { uex: listed[0] || byUuid || candidates[0], all: candidates };
}

const addonByName = new Map(rsiAddons.map((a) => [norm(addonName(a.name)), a]));
for (const it of items.values()) {
  if (shipByName.has(norm(it.n))) continue; // wiki lists ships as items too; the ship entry wins
  const addon = /^Module\b/.test(it.d.type || '') && addonByName.get(norm(it.n));
  if (addon) it.d.storeAddon = { usd: addon.usd, available: addon.available, warbond: addon.warbond, url: addon.url, checked: rsiAddonsChecked };
  // The wiki's cargo item for a commodity ("Laranite", Cargo / Cargo) is replaced by the commodity entry.
  if (commodityNames.has(norm(it.n)) && /cargo/i.test(it.d.type || '') && !it.d.shops?.length) continue;
  const { uex, all } = uexFor(it);
  if (uex) {
    it.d.uexId = uex.id;
    const company = all.map((u) => clean(u.company)).find(Boolean);
    if (!it.d.manufacturer && company) it.d.manufacturer = company;
    if (uex.image) it.d.image = uex.image; // shown when cstone has no picture
    if (market.market[uex.id]) it.d.market = market.market[uex.id];
  }
  delete it.d.uuid;
  if (isJunk(it.d.manufacturer)) delete it.d.manufacturer;
  // Pictures when cstone has none: the wiki page's image. Never a player's photo from a UEX offer: those are theirs.
  if (wikiImages[it.n]) it.d.wikiImage = wikiImages[it.n];
  if (it.d.market) delete it.d.market.photo;
  const tip = tipFor(it.n);
  if (tip) it.d.tips = tip;
  const bp = bpByName.get(norm(it.n));
  if (bp) it.d.blueprint = bp.id;
  // Same shop reported by several sources: keep the first (cstone > wiki > uex > scminer order of insertion).
  const seen = new Set();
  it.d.shops = it.d.shops.filter((s) => {
    const k = norm(s.where);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  it.d.sources = [...new Set(it.d.sources)];
  it.s = it.d.category || it.d.classification || it.d.type || '';
  if (!it.d.shops.length) delete it.d.shops;
  add(it);
}

// ---------- Missions: wiki missions + blueprint rewards from sc-craft ----------
const seenMission = new Set();
const missionTitleKey = new Map(); // mission entry -> the key of the contract title it stands for
for (const m of wiki?.missions || []) {
  if (isJunk(m.title) || m.title.startsWith('[')) continue; // fill-in title: only used to place blueprint missions
  // A title the wiki made out of the contract's code name, with no text: scmdb.net has the real ones, or the
  // contract is not offered.
  if (!m.description && m.debugName && flat(m.debugName).endsWith(flat(m.title))) {
    const real = scmdbByDebug.get(m.debugName);
    if (!real) continue;
    m.title = real.title;
    m.description = real.description;
  }
  const k = norm(m.title);
  const rewards = bpByMission.get(k)?.bps;
  const dupKey = `${k}|${m.giver}|${m.rewardMin}`;
  if (seenMission.has(dupKey)) continue;
  seenMission.add(dupKey);
  const sc = scmdbByDebug.get(m.debugName);
  const giver = cleanGiver(m.giver) || cleanGiver(sc?.contractor) || undefined;
  const faction = clean(m.faction) || (giver ? undefined : clean(sc?.faction)) || undefined;
  const entry = add({
    t: 'mission',
    n: cleanMissionText(m.title),
    s: [giver || faction, (m.systems || []).join(', ')].filter(Boolean).join(' · '),
    d: { ...m, description: cleanMissionText(m.description), faction, giver, minStanding: clean(m.minStanding), blueprints: rewards || undefined },
  });
  missionTitleKey.set(entry, { exact: m.debugName });
}
const wikiMissionKeys = new Set((wiki?.missions || []).filter((m) => !m.title.startsWith('[')).map((m) => norm(m.title)));
for (const [k, v] of bpByMission) {
  if (wikiMissionKeys.has(k) || isRewardTable(v.name)) continue;
  const entry = add({ t: 'mission', n: missionDisplay(v.name), s: 'Blueprint reward', d: { blueprints: v.bps, ...missionInfo(v.name) } });
  missionTitleKey.set(entry, { key: titleKey(v.name) });
}

// ---------- Missions: what scmdb.net adds (cooldown, limits, rank, reputation, where, enemies, cargo) ----------
// A mission page is one contract (a wiki mission: found by the game's own contract name) or a title with its
// variants for the other systems and difficulties (a blueprint mission, or one only scmdb.net has): ranges.
const versionNum = (v) => String(v || '0').split('.').map((n) => parseInt(n, 10) || 0).reduce((a, n) => a * 1000 + n, 0);
const lowest = (list, pick) => list.filter(Boolean).sort((a, z) => pick(a) - pick(z))[0] || null;
const range = (list) => {
  const v = list.filter((n) => Number.isFinite(n) && n > 0);
  return v.length ? { min: Math.min(...v), max: Math.max(...v) } : null;
};
const latestSeen = scmdbContracts.map((c) => c.firstSeen).filter(Boolean).sort((a, z) => versionNum(z) - versionNum(a))[0] || null;
function scmGroup(list) {
  const rep = (key) => {
    const by = new Map();
    for (const c of list) for (const r of c[key] || []) {
      const k = `${r.faction}|${r.track}`;
      if (!by.has(k)) by.set(k, { faction: r.faction, track: r.track, amounts: [] });
      by.get(k).amounts.push(r.amount);
    }
    return [...by.values()].map((r) => ({ faction: r.faction, track: r.track, ...range(r.amounts) }));
  };
  const enemies = new Map();
  for (const c of list) for (const g of c.enemies || []) {
    const k = `${g.role}|${g.kind}`;
    if (!enemies.has(k)) enemies.set(k, { role: g.role, kind: g.kind, min: g.min, max: g.max, ships: new Set() });
    const x = enemies.get(k);
    x.min = Math.min(x.min, g.min);
    x.max = Math.max(x.max, g.max);
    for (const s of g.ships) if (!/^\+\d+$/.test(s)) x.ships.add(s);
  }
  const places = (key) => ({ names: uniq(list.flatMap((c) => c[key] || [])).slice(0, 10), count: Math.max(0, ...list.map((c) => c[`${key}Count`] || 0)) });
  const cargo = list.map((c) => c.cargo).find(Boolean) || null;
  const items = new Map();
  for (const c of list) for (const i of c.items || []) items.set(i.name, Math.max(items.get(i.name) || 0, i.amount || 0));
  const first = lowest(list.filter((c) => c.firstSeen), (c) => versionNum(c.firstSeen))?.firstSeen || null;
  return {
    contracts: list.length,
    reward: range(list.map((c) => c.reward)),
    timeLimit: range(list.map((c) => c.timeLimit)),
    cooldown: range(list.map((c) => c.cooldown)),
    abandonCooldown: range(list.map((c) => c.abandonCooldown)),
    reacceptAfterFail: list.every((c) => c.reacceptAfterFail === true) ? true : list.every((c) => c.reacceptAfterFail === false) ? false : undefined,
    maxPlayers: Math.max(0, ...list.map((c) => c.maxPlayers || 0)) || null,
    minRank: lowest(list.map((c) => c.minRank), (r) => r.min),
    maxRank: list.map((c) => c.maxRank).filter(Boolean).sort((a, z) => z.min - a.min)[0] || null,
    rep: rep('rep'),
    repFail: rep('repFail'),
    lockout: uniq(list.flatMap((c) => c.lockout || [])),
    from: places('from'),
    to: places('to'),
    enemies: [...enemies.values()].map((g) => ({ ...g, ships: [...g.ships].slice(0, 8), shipCount: g.ships.size })),
    cargo,
    items: [...items].map(([name, amount]) => ({ name, amount })),
    next: uniq(list.flatMap((c) => c.next || [])).slice(0, 8),
    after: uniq(list.flatMap((c) => c.after || [])).slice(0, 8),
    firstSeen: first,
    isNew: !!first && first === latestSeen && versionNum(first) > versionNum('4.9.0'),
    knownIssue: list.map((c) => c.knownIssue).find(Boolean) || null,
    types: uniq(list.map((c) => c.type)),
  };
}
const normC = (s) => norm(String(s || ''));
// StarStrings' title tags (scripts/starstrings-tags.js), used only where scmdb.net has nothing: the reputation
// of a mission it lists none for, and a blueprint mission it has no blueprint pool for.
const starTags = new Map(((() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'starstrings-tags.json'), 'utf8')); } catch { return []; } })()).map((t) => [titleKey(t.title), t]));
let starRep = 0, starBp = 0;
// The blueprints a mission gives, from scmdb.net's pools (one blueprint drawn per pool, by weight): used only
// when sc-craft.tools lists none for the mission, as for a patch it has not caught up with yet.
let scmBpMissions = 0;
function scmBlueprints(list) {
  const best = new Map();
  for (const c of list) for (const p of c.blueprintPools || []) {
    if (p.on && p.on !== 'complete') continue;
    const total = (p.items || []).reduce((a, i) => a + i.weight, 0);
    for (const i of p.items || []) {
      const chance = (p.chance ?? 1) * (i.weight / total);
      if (chance > (best.get(i.name) || 0)) best.set(i.name, chance);
    }
  }
  return [...best].map(([name, chance]) => ({ name, chance: Math.round(chance * 1000) / 1000 }));
}
function scmFillBlueprints(d, list) {
  if (d.blueprints?.length) return;
  const bps = scmBlueprints(list);
  if (bps.length) { d.blueprints = bps; scmBpMissions++; }
}
function starFill(scm, list, giver, hasBlueprints) {
  const t = starTags.get(titleKey(list[0]?.title));
  if (!t) return;
  if (t.rep && !scm.rep.length) { scm.rep = [{ faction: giver || clean(list[0].faction) || 'Reputation', track: 'Standing', min: t.rep, max: t.rep, starStrings: true }]; starRep++; }
  if (t.bp && !hasBlueprints && !list.some((c) => c.blueprintPools?.length)) { scm.blueprintHint = true; starBp++; }
}
const scmByTitle = new Map();
for (const c of scmdbContracts) {
  const k = titleKey(c.title);
  if (!scmByTitle.has(k)) scmByTitle.set(k, []);
  scmByTitle.get(k).push(c);
}
const coveredKeys = new Set();
let scmEnriched = 0;
for (const e of entries) {
  const ref = missionTitleKey.get(e);
  if (e.t !== 'mission' || !ref) continue;
  let list = [];
  if ('exact' in ref) { // null for the wiki's tutorials, which have no contract
    const seed = scmdbByDebug.get(ref.exact);
    if (seed) { list = [seed]; coveredKeys.add(titleKey(seed.title)); }
  } else {
    list = scmByTitle.get(ref.key) || [];
    coveredKeys.add(ref.key);
    // A title with fill-in tokens also stands for the filled-in ones ("Defend ~mission(Objects) and Escort
    // Employees" is "Defend Fuel Tanks and Escort Employees"): the token matches any words.
    if (!list.length && ref.key.includes('qqslotqq') && ref.key.replace(/qqslotqq/g, '').replace(/s+/g, '').length >= 12) { // enough fixed words that it is not any title
      const re = new RegExp(`^${ref.key.split('qqslotqq').map((p) => p.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`);
      for (const [k, contracts] of scmByTitle) if (re.test(k)) { list = list.concat(contracts); coveredKeys.add(k); }
    }
  }
  if (!list.length) continue;
  e.d.scm = scmGroup(list);
  scmFillBlueprints(e.d, list);
  starFill(e.d.scm, list, e.d.giver, e.d.blueprints?.length);
  scmEnriched++;
  const givers = uniq(list.map((c) => c.contractor));
  if (!e.d.giver && givers.length === 1) e.d.giver = cleanGiver(givers[0]);
  if (!e.d.faction && !e.d.giver) e.d.faction = clean(uniq(list.map((c) => c.faction))[0]);
  if (!e.d.systems?.length) e.d.systems = uniq(list.flatMap((c) => c.systems));
  // A blueprint mission is known by its blueprints only; the contracts add what it pays, what kind of job
  // it is and where.
  if (!e.d.rewardMin && e.d.scm.reward) {
    e.d.rewardMin = e.d.scm.reward.min;
    e.d.rewardMax = e.d.scm.reward.max;
    e.d.currency = 'UEC';
  }
  if (!e.d.kinds?.length && e.d.scm.types.length) e.d.kinds = e.d.scm.types;
  if (e.s === 'Blueprint reward' && (e.d.giver || e.d.faction)) e.s = [e.d.giver || e.d.faction, (e.d.systems || []).join(', ')].filter(Boolean).join(' · ');
  if (e.d.legal == null) e.d.legal = list.every((c) => c.illegal) ? 'Illegal' : list.every((c) => c.illegal === false) ? 'Legal' : undefined;
}
// Contracts scmdb.net lists that have no page yet (their title is not among the ones above): one page per
// title and contractor. Retired ("legacy") contracts are left out.
const scmNew = new Map();
for (const c of scmdbContracts) {
  if (c.legacy || coveredKeys.has(titleKey(c.title))) continue;
  const k = `${titleKey(c.title)}|${normC(c.contractor)}`;
  if (!scmNew.has(k)) scmNew.set(k, []);
  scmNew.get(k).push(c);
}
for (const list of scmNew.values()) {
  const c = list[0];
  const giver = cleanGiver(c.contractor) || undefined;
  const faction = clean(c.faction) || undefined;
  const systems = uniq(list.flatMap((x) => x.systems));
  const reward = range(list.map((x) => x.reward));
  add({
    t: 'mission',
    n: cleanMissionText(c.title),
    s: [giver || faction, systems.join(', ')].filter(Boolean).join(' · '),
    d: {
      title: c.title,
      debugName: c.debugName,
      description: cleanMissionText(String(c.description || '').replace(/\\n/g, '\n')),
      giver,
      faction: giver ? undefined : faction,
      legal: c.illegal ? 'Illegal' : 'Legal',
      rewardMin: reward?.min,
      rewardMax: reward?.max,
      currency: reward ? 'UEC' : undefined,
      systems,
      combat: list.some((x) => x.enemies.length) || undefined,
      hauling: list.some((x) => x.cargo) || undefined,
      shareable: list.some((x) => x.shareable) || undefined,
      onceOnly: list.every((x) => x.onceOnly) || undefined,
      kinds: uniq(list.map((x) => missionKind(x.debugName))),
      scmdbOnly: true,
      blueprints: (() => { const b = scmBlueprints(list); if (b.length) scmBpMissions++; return b.length ? b : undefined; })(),
      scm: (() => { const g = scmGroup(list); starFill(g, list, giver, scmBlueprints(list).length); return g; })(),
    },
  });
}
console.log(`StarStrings tags used: ${starRep} reputations, ${starBp} blueprint marks`);
console.log(`missions: ${scmEnriched} enriched from scmdb.net, ${scmNew.size} added that only scmdb.net has, ${scmBpMissions} with blueprints from scmdb.net`);

// ---------- Minerals (scminer.rocks) ----------
// scminer lists some minerals twice in its price data (ore and refined); the entry with a price wins.
const priceByMineral = new Map();
for (const m of miner?.market?.minerals || []) {
  const prev = priceByMineral.get(norm(m.name));
  if (!prev || (!prev.bestSellPricePerScu && m.bestSellPricePerScu)) priceByMineral.set(norm(m.name), m);
}
// As on scminer.rocks' mineral cards: the server base value ("200,000" aUEC/SCU) and the volatile
// ores, which must be sold or refined quickly (the site flags Quantainium and Savrilium).
const baseValue = (v) => { const n = parseInt(String(v || '').replace(/,/g, ''), 10); return Number.isFinite(n) && n > 0 ? n : undefined; };
const VOLATILE_MINERALS = /quanta?inium|savrilium/i;
for (const m of miner?.minerals || []) {
  const market = priceByMineral.get(norm(m.name));
  add({
    t: 'mineral',
    n: m.name,
    // "Mineral · Rare": what it is, then how rare. How it is mined is a fact in the detail.
    s: `Mineral · ${m.tier ? m.tier.charAt(0).toUpperCase() + m.tier.slice(1) : ''}`.replace(/ · $/, ''),
    d: {
      tier: m.tier,
      category: m.category,
      signature: m.scanSignature,
      rs: Array.isArray(m.values) && m.values.length ? m.values : undefined, // radar signature of 1 to 10 rocks
      baseValue: baseValue(m.props?.value),
      volatile: VOLATILE_MINERALS.test(m.name) || undefined,
      props: m.props,
      locations: m.locations,
      bestSell: market?.bestSellPricePerScu ? { price: market.bestSellPricePerScu, where: market.bestTerminal } : undefined,
      commodity: commodityNames.has(norm(m.name)) || undefined, // trade prices and demand per terminal
      usedIn: bpByResource.has(norm(m.name)) ? [...bpByResource.get(norm(m.name))].slice(0, 60) : undefined,
      usedInCount: bpByResource.get(norm(m.name))?.size,
      url: `https://scminer.rocks/data/mineral-directory?search=${encodeURIComponent(m.name)}`,
    },
  });
}

// ---------- Commodities (UEX): price, stock and demand per trade terminal ----------
const mineralNames = new Set((miner?.minerals || []).map((m) => norm(m.name)));
for (const c of commodities?.commodities || []) {
  const tags = [c.kind, c.illegal && 'illegal', c.volatile && 'volatile', c.explosive && 'explosive'].filter(Boolean);
  add({
    t: 'commodity',
    n: c.name,
    s: tags.join(' · '),
    d: {
      code: c.code,
      illegal: c.illegal,
      mineral: mineralNames.has(norm(c.name)), // links to the mining entry
      locations: c.locations.map((l) => ({ ...l, updated: isoDay(l.updated) })),
      refinery: (c.refinery || []).map((l) => ({ ...l, updated: isoDay(l.updated) })), // what refineries pay for it raw
      wikiUrl: c.wiki,
      url: `https://uexcorp.space/commodities/info/name/${encodeURIComponent(c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'))}/`,
    },
  });
}

// ---------- Locations (wiki) ----------
for (const l of wiki?.locations || []) {
  if (!l.name || isJunk(l.name)) continue;
  add({ t: 'location', n: l.name, s: [l.type, l.parent, l.system].filter(Boolean).join(' · '), d: l });
}

// ---------- Factions (wiki): who they are and their reputation ladder ----------
for (const f of factions?.factions || []) {
  add({
    t: 'faction',
    n: f.name,
    s: [f.type, f.area, f.focus].filter(Boolean).join(' · '),
    d: {
      ...f,
      // The wiki's headquarters field sometimes holds the faction's description (Vaughn's): a place is short.
      headquarters: f.headquarters && String(f.headquarters).length <= 100 ? f.headquarters : null,
      url: `https://starcitizen.tools/${encodeURIComponent(f.name.replace(/ /g, '_'))}`,
      // The faction's logo as starcitizen.tools hosts it, with which tile it needs behind it (light for
      // dark logos); only real logos are used: a faction without one shows no picture.
      logo: factionLogos[f.name] && { url: factionLogos[f.name].url, w: factionLogos[f.name].w, h: factionLogos[f.name].h, tile: factionLogos[f.name].tile, page: factionLogos[f.name].page },
    },
  });
}

// ---------- Systems: hand-written overviews (the map comes with the overview) ----------
// Each planet with its moons and landing zones, from the wiki's location tree.
const childrenOf = (parent, re) => (wiki?.locations || []).filter((l) => l.parent === parent && re.test(l.type || '') && !isJunk(l.name)).map((l) => l.name);
for (const sys of curated('systems.json')?.systems || []) {
  const overview = {
    star: sys.star,
    summary: sys.summary,
    bodies: sys.planets.map((name) => ({ name, moons: childrenOf(name, /^Moon$/), zones: childrenOf(name, /^LandingZone$/) })),
    stations: [...new Set(childrenOf(sys.name, /^Manmade$/))].filter((n) => !/^(Asteroid|RSI Event)/.test(n)),
    jumpPoints: childrenOf(sys.name, /^Anomaly$/).map((n) => n.replace(new RegExp(`^${sys.name} - `), '').replace(/ ?Jump Point ?/g, ' ').trim()),
  };
  const existing = entries.find((e) => e.t === 'location' && norm(e.n) === norm(sys.name));
  if (existing) {
    existing.d.overview = overview;
    existing.s = `Star system · ${sys.planets.length} planets`;
  } else add({ t: 'location', n: sys.name, s: 'Star system', d: { type: 'Star system', overview } });
}

// ---------- Variants: items and blueprints that differ only by a quoted colour or edition ----------
const families = new Map();
for (const e of entries) {
  if (e.t !== 'item' && e.t !== 'blueprint') continue;
  const base = baseName(e.n);
  const k = `${e.t}|${norm(base)}`;
  if (!families.has(k)) families.set(k, { base, members: [] });
  families.get(k).members.push(e);
}
for (const { base, members } of families.values()) {
  if (members.length < 2) continue;
  const names = members.map((m) => m.n).sort((a, z) => (a === base ? -1 : z === base ? 1 : a.localeCompare(z)));
  // A skin is the same item with other paint: the base's stats (category, attributes, loot) fill what its own
  // record lacks. Shops stay its own, since the skin is sold apart from the base.
  const parent = members.find((m) => m.n === base && m.t === 'item');
  for (const m of members) {
    m.d.base = base;
    m.d.variants = names;
    if (parent && m !== parent) for (const k of ['category', 'attrs', 'lootable']) if (m.d[k] == null && parent.d[k] != null) m.d[k] = parent.d[k];
  }
}

// Hand weapons cstone has no page for keep their wiki figures only (damage, modes, magazine); the attribute rows
// cstone would give for those figures are written from them, in cstone's wording and only where cstone has none,
// so every hand weapon shows the same rows. Volume, scope/barrel sizes and bullet speed stay absent: no source has them.
for (const e of entries) {
  const w = e.d?.weapon;
  if (e.t !== 'item' || !w?.modes || !/^FPS Weapon/i.test(e.d.type || '')) continue;
  const a = (e.d.attrs ||= {});
  const set = (k, v) => { if (a[k] == null && v != null) a[k] = v; };
  const rpm = (n) => `${Math.round(n || 0)} /min`, dmg = (n) => `${+(n || 0).toFixed(2)} dmg/s`;
  set('MAGAZINE CAPACITY', w.magazine != null ? String(w.magazine) : null);
  set('ALPHA DAMAGE', w.perShot != null ? String(+w.perShot.toFixed(2)) : null);
  const by = (m) => w.modes.find((x) => x.mode === m);
  for (const m of ['Single', 'Burst', 'Rapid']) {
    set(`${m.toUpperCase()} FIRERATE`, rpm(by(m)?.rpm));
    set(`${m.toUpperCase()} DPS`, dmg(by(m)?.dps));
  }
  if (by('Beam')) set('BEAM DPS', dmg(by('Beam').dps));
  set('MAX FIRERATE', rpm(Math.max(0, ...w.modes.map((x) => x.rpm || 0))));
  set('MAX DPS', dmg(Math.max(0, ...w.modes.map((x) => x.dps || 0))));
}

// ---------- Activities ----------
// The Executive Hangar: the Pyro contested-zone chain that ends in a PYAM Exec ship. Gathered from the
// starcitizen.tools article, contestedzonetimers.com (cycle, cooldowns, 4.10.2), expcarry.com's contested
// zones guide and The Orbital Ledger (the doors on the way to each compboard, 4.10.2); the overlay draws
// the live timer from the cycle.
// The zone maps are the community's (Terada: Checkmate, Orbituary, Ruin Station; u/Kerast: the
// Executive Hangar and the Supervisor stations), shown from contestedzonetimers.com, never copied here.
const ZONE_MAPS = require('../app/zone-maps.json').map((m) => ({
  ...m,
  name: m.name || m.places[0],
  url: `https://contestedzonetimers.com/maps/${encodeURIComponent(m.file + ' Map')}.webp`,
  source: 'contestedzonetimers.com',
  sourceUrl: 'https://contestedzonetimers.com/contested-zone-maps',
}));
const mapInfo = ({ name, url, w, h, by, byUrl, source, sourceUrl }) => ({ name, url, w, h, by, byUrl, source, sourceUrl });
// The location pages of those places show their map too.
for (const m of ZONE_MAPS) {
  for (const place of m.places) {
    const loc = entries.find((e) => e.t === 'location' && e.n === place);
    if (loc) loc.d.zoneMap = mapInfo(m);
  }
}
const shipNamed = (n) => [...shipByName.values()].find((s) => s.n === n)?.n || null;
add({
  t: 'activity',
  n: 'Executive Hangar',
  s: 'Pyro · PYAM-EXHANG-0-1 · contested zones',
  d: {
    kind: 'hangar',
    aliases: ['Exec Hangar', 'Hangar Executivo', 'Executive Hangar timer', 'PYAM Exec'],
    location: 'PYAM-EXHANG-0-1',
    system: 'Pyro',
    // In the order of a run: red keycards first, the compboards next, the hangar last.
    route: [
      { where: ['PYAM-SUPVISR-3-4', 'PYAM-SUPVISR-3-5'], what: 'Red keycards (2): they open compboard rooms at Checkmate and Orbituary' },
      { where: ['Checkmate'], what: 'Compboards 1, 2 and 3', near: 'Monox' },
      { where: ['Orbituary'], what: 'Compboards 4 and 7', near: 'Bloom' },
      { where: ['Ruin Station'], what: 'Compboards 5 and 6', near: 'Terminus' },
      { where: ['PYAM-EXHANG-0-1'], what: 'Put compboards 1–7 in their slots while the hangar is open, then claim the ship at the ASOP terminal' },
    ],
    // The doors on the way to each board and the keycards they take. Boards 2 and 3 share one room
    // behind Checkmate's hangar blue door, and boards 4 and 7 the red door at Orbituary, so a run takes
    // 2 red, 3 blue and the Crypt keycard (plus fuses).
    boards: [
      { n: 1, where: 'Checkmate', doors: 'Fuse door, red door', red: 1 },
      { n: 2, where: 'Checkmate', doors: 'Fuse door, hangar blue door', blue: 1 },
      { n: 3, where: 'Checkmate', doors: 'Same hangar room as board 2', shared: true },
      { n: 4, where: 'Orbituary', doors: 'Fuse door, red door, fuse door', red: 1 },
      { n: 5, where: 'Ruin Station', doors: 'Timed vault door, Crypt door', crypt: 1 },
      { n: 6, where: 'Ruin Station', doors: 'Timed vault door' },
      { n: 7, where: 'Orbituary', doors: 'Board 4\'s red door, a fuse door, 2 blue doors', blue: 2, shared: true },
    ],
    keycards: { red: 2, blue: 3, crypt: 1 },
    maps: ZONE_MAPS.map((m) => ({ places: m.places, ...mapInfo(m) })),
    // Each spot's cooldown after someone takes its keycard or compboard (minutes).
    cooldowns: [
      ['PYAM-SUPVISR-3-4', 'Red keycard', 30], ['PYAM-SUPVISR-3-5', 'Red keycard', 30],
      ['Checkmate', 'Blue keycard terminal 1', 15], ['Checkmate', 'Blue keycard terminal 2', 15], ['Checkmate', 'Blue keycard terminal 3', 15],
      ['Checkmate', 'Compboard 1', 30], ['Checkmate', 'Compboard 2', 30], ['Checkmate', 'Compboard 3', 30],
      ['Orbituary', 'Blue keycard terminal 1', 15], ['Orbituary', 'Blue keycard terminal 2', 15],
      ['Orbituary', 'Compboard 4', 30], ['Orbituary', 'Compboard 7', 30],
      ['Ruin Station', 'The Crypt keycard', 15], ['Ruin Station', 'The Last Resort keycard', 15], ['Ruin Station', 'The Wasteland keycard', 15],
      ['Ruin Station', 'Compboard 5', 30], ['Ruin Station', 'Compboard 6', 30],
    ].map(([where, what, minutes]) => ({ where, what, minutes })),
    // Each in a military or a stealth livery; the names the database knows link to the ship.
    rewards: ['Corsair PYAM Exec', 'Cutlass Black PYAM Exec', 'F8C Lightning PYAM Exec', 'Hornet F7A Mk II PYAM Exec', 'RSI Meteor PYAM Exec', 'Syulen PYAM Exec', 'Scorpius', 'Guardian MX']
      .map((n) => ({ name: n, ship: shipNamed(n) })),
    url: 'https://starcitizen.tools/PYAM-EXHANG-0-1',
    guideUrl: 'https://starcitizen.tools/Guide:Executive_Hangars',
    timerUrl: 'https://contestedzonetimers.com',
    mapsUrl: 'https://contestedzonetimers.com/contested-zone-maps',
    trackerUrl: 'https://undisputednoobs.com/exec-hangar-tracker/',
  },
});

// ---------- Ship components in full (collect-components.js), for the loadout calculator ----------
// Matched to the item of the same name; an item a ship flies with that only the wiki lists still gets its figures.
const componentsRaw = load('components.json');
if (componentsRaw) {
  const byName = new Map(componentsRaw.components.map((c) => [norm(c.name), c]));
  let matched = 0;
  for (const e of entries) {
    if (e.t !== 'item') continue;
    const c = byName.get(norm(e.n));
    if (!c) continue;
    const { uuid, name, ...comp } = c;
    e.d.comp = comp;
    matched++;
  }
  // The wiki files some ships' pilot guns as turrets and gives no pilot DPS (since 5.0.0): add their burst DPS up.
  for (const { t, d } of entries) {
    if (t !== 'ship' || d.pilotDps > 0) continue;
    const guns = (d.loadout || []).filter((l) => l.type === 'WeaponGun' && l.control === 'pilot');
    d.pilotDps = guns.reduce((sum, l) => sum + (byName.get(norm(l.item))?.weapon?.burst || 0), 0) || undefined;
  }
  console.log(`components: ${matched} items with full figures, of ${componentsRaw.components.length} read`);
}

// ---------- Write ----------
const meta = {
  builtAt: new Date().toISOString(),
  // The Star Citizen PU version the data is for: the newest that UEX or scmdb.net report (scmdb.net reads the
  // game's own files, so it often has a new patch before UEX does; sc-craft/scminer as a fallback).
  gameVersion: [commodities?.gameVersion, scmdbRaw?.version, craft?.version]
    .map((v) => String(v || '').match(/\d+\.\d+(\.\d+)?/)?.[0]).filter(Boolean)
    .sort((a, z) => versionNum(z) - versionNum(a))[0] || null,
  sources: {
    'sc-craft.tools': craft && { version: craft.version, fetchedAt: craft.fetchedAt },
    'scminer.rocks': miner && { version: miner.version, fetchedAt: miner.fetchedAt },
    'finder.cstone.space': cstone && { fetchedAt: cstone.fetchedAt },
    'starcitizen.tools': wiki && { fetchedAt: wiki.fetchedAt },
    'starcitizen.tools components': componentsRaw && { fetchedAt: componentsRaw.fetchedAt },
    'uexcorp.space (prices, as used by spviewer)': ships && { fetchedAt: ships.fetchedAt },
    'robertsspaceindustries.com ship matrix': ships?.rsiMatrix?.length ? { fetchedAt: ships.fetchedAt } : undefined,
    'robertsspaceindustries.com store prices': rsiPrices && { fetchedAt: rsiPrices.fetchedAt },
    'uexcorp.space marketplace': market && { fetchedAt: market.fetchedAt },
  },
  counts: entries.reduce((acc, e) => ((acc[e.t] = (acc[e.t] || 0) + 1), acc), {}),
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ meta, entries }));
console.log(meta.counts, `${(fs.statSync(OUT).size / 1048576).toFixed(1)} MB -> ${OUT}`);
