// Read-only dry-run audit for synchronizing `inventory` -> `public_catalog` in Piel Divina (pieldivina-8e167).
// Public visibility rule: ONLY sealed units >= 1 (decants remain internal inventory/POS only).
// Strictly performs GET requests only. Never writes to Firestore.
// Usage: node scripts/sync-public-catalog-dry-run.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PROJECT_ID = 'pieldivina-8e167';
const BASE_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

function getFirebaseCliToken() {
  const cfgPath = path.join(os.homedir(), '.config', 'configstore', 'firebase-tools.json');
  if (!fs.existsSync(cfgPath)) {
    throw new Error('No se encontró sesión de Firebase CLI (~/.config/configstore/firebase-tools.json).');
  }
  const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const token = raw?.tokens?.access_token;
  if (!token) {
    throw new Error('No hay access_token válido en Firebase CLI. Ejecuta un comando de lectura de firebase CLI primero.');
  }
  return token;
}

function decodeValue(val) {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) return (val.arrayValue.values || []).map(decodeValue);
  if ('mapValue' in val) {
    const out = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) out[k] = decodeValue(v);
    return out;
  }
  if ('timestampValue' in val) return val.timestampValue;
  return val;
}

function decodeDoc(doc) {
  const id = doc.name.split('/').pop();
  const data = {};
  for (const [k, v] of Object.entries(doc.fields || {})) data[k] = decodeValue(v);
  return { id, data };
}

async function fetchAllDocs(collectionName, token) {
  const docs = [];
  let pageToken = '';
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  while (true) {
    const url = `${BASE_URL}/${collectionName}?pageSize=300${
      pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
    }`;
    const res = await fetch(url, { method: 'GET', headers });
    if (!res.ok) throw new Error(`HTTP ${res.status} leyendo ${collectionName}`);
    const json = await res.json();
    if (Array.isArray(json.documents)) {
      for (const d of json.documents) docs.push(decodeDoc(d));
    }
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return docs;
}

function getDecantConfig(item) {
  const hasExplicitFlags =
    typeof item.decant5mlEnabled === 'boolean' ||
    typeof item.decant10mlEnabled === 'boolean' ||
    typeof item.decant30mlEnabled === 'boolean';
  let enabled5ml = false;
  let enabled10ml = false;
  let enabled30ml = false;
  if (hasExplicitFlags) {
    enabled5ml = Boolean(item.decant5mlEnabled);
    enabled10ml = Boolean(item.decant10mlEnabled);
    enabled30ml = Boolean(item.decant30mlEnabled);
  } else if (item.hasDecants) {
    enabled5ml = true;
  }
  return { enabled5ml, enabled10ml, enabled30ml };
}

function hasEnabledDecantStock(item) {
  if (!item || item.categoryType !== 'Perfumes') return false;
  const cfg = getDecantConfig(item);
  return (
    (cfg.enabled5ml && Number(item.decants5ml || 0) > 0) ||
    (cfg.enabled10ml && Number(item.decants10ml || 0) > 0) ||
    (cfg.enabled30ml && Number(item.decants30ml || 0) > 0)
  );
}

function hasAnyRawDecantStock(item) {
  if (!item || item.categoryType !== 'Perfumes') return false;
  return (
    Number(item.decants5ml || 0) > 0 ||
    Number(item.decants10ml || 0) > 0 ||
    Number(item.decants30ml || 0) > 0
  );
}

// Public visibility strictly requires sealed units >= 1 (decants are internal only)
function isVisibleInPublicCatalog(item) {
  return Number(item?.units ?? 0) > 0;
}

// Public catalog payload strictly omits private cost fields and all decant fields
function buildPublicCatalogItem(item, docId) {
  const publicItem = {
    id: docId,
    productId: item.productId,
    storeId: item.storeId,
    units: item.units,
    name: item.name,
    brand: item.brand,
    category: item.category,
    gender: item.gender,
    capacity: item.capacity,
    categoryType: item.categoryType,
    image: item.image,
    sellingPrice: item.sellingPrice,
    originalPrice: item.originalPrice,
  };
  return JSON.parse(JSON.stringify(publicItem));
}

function diffKeys(expected, actual) {
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  return Array.from(keys).filter((k) => JSON.stringify(expected[k]) !== JSON.stringify(actual[k]));
}

async function main() {
  const token = getFirebaseCliToken();
  const [invDocs, pubDocs] = await Promise.all([
    fetchAllDocs('inventory', token),
    fetchAllDocs('public_catalog', null),
  ]);

  const invById = new Map(invDocs.map((d) => [d.id, d.data]));
  const pubById = new Map(pubDocs.map((d) => [d.id, d.data]));

  const toCreate = [];
  const toUpdate = [];
  const toDelete = [];
  const hiddenOnlyEnabledDecants = [];
  const hiddenOnlyAnyRawDecants = [];
  let unchangedVisible = 0;
  let unchangedHidden = 0;

  for (const [id, inv] of invById.entries()) {
    const visible = isVisibleInPublicCatalog(inv);
    const existingPub = pubById.get(id);

    if (!visible) {
      if (hasEnabledDecantStock(inv)) {
        hiddenOnlyEnabledDecants.push({
          id,
          name: inv.name,
          brand: inv.brand,
          units: inv.units,
          decants5ml: inv.decants5ml || 0,
          decants10ml: inv.decants10ml || 0,
          decants30ml: inv.decants30ml || 0,
          currentlyInPublicCatalog: Boolean(existingPub),
        });
      }
      if (hasAnyRawDecantStock(inv)) {
        hiddenOnlyAnyRawDecants.push({
          id,
          name: inv.name,
          units: inv.units,
          decants5ml: inv.decants5ml || 0,
          decants10ml: inv.decants10ml || 0,
          decants30ml: inv.decants30ml || 0,
        });
      }

      if (existingPub) {
        toDelete.push({ id, name: inv.name, invUnits: inv.units, pubUnits: existingPub.units });
      } else {
        unchangedHidden++;
      }
      continue;
    }

    const expectedPub = buildPublicCatalogItem(inv, id);
    if (!existingPub) {
      toCreate.push({ id, name: inv.name, invUnits: inv.units });
      continue;
    }

    const changedKeys = diffKeys(expectedPub, existingPub);
    if (changedKeys.length === 0) {
      unchangedVisible++;
    } else {
      toUpdate.push({ id, name: inv.name, invUnits: inv.units, pubUnits: existingPub.units, changedKeys });
    }
  }

  const orphanDeletes = [];
  for (const [id, pub] of pubById.entries()) {
    if (!invById.has(id)) {
      orphanDeletes.push({ id, name: pub.name, pubUnits: pub.units });
    }
  }

  const toUpdateUnits = toUpdate.filter((u) => u.changedKeys.includes('units')).length;
  const toUpdateStripDecants = toUpdate.filter((u) =>
    u.changedKeys.some((k) => k.toLowerCase().includes('decant'))
  ).length;
  const toUpdateStripDecantsOnly = toUpdate.filter(
    (u) =>
      !u.changedKeys.includes('units') &&
      u.changedKeys.some((k) => k.toLowerCase().includes('decant'))
  ).length;

  console.log(
    JSON.stringify(
      {
        projectId: PROJECT_ID,
        mode: 'DRY_RUN_READ_ONLY',
        visibilityRule: 'SEALED_UNITS_ONLY (units >= 1; decants omitted from public_catalog)',
        totals: {
          inventory: invDocs.length,
          publicCatalogCurrent: pubDocs.length,
          publicCatalogExpected: unchangedVisible + toCreate.length + toUpdate.length,
          toCreate: toCreate.length,
          toUpdate: toUpdate.length,
          toUpdateUnits,
          toUpdateStripDecants,
          toUpdateStripDecantsOnly,
          toDelete: toDelete.length,
          orphanDeletes: orphanDeletes.length,
          unchangedVisible,
          unchangedHidden,
          perfumesHiddenOnlyEnabledDecants: hiddenOnlyEnabledDecants.length,
          perfumesHiddenOnlyAnyRawDecants: hiddenOnlyAnyRawDecants.length,
        },
        perfumesHiddenOnlyEnabledDecants: hiddenOnlyEnabledDecants,
        samples: {
          toCreate: toCreate.slice(0, 10),
          toUpdateUnits: toUpdate.filter((u) => u.changedKeys.includes('units')).slice(0, 10),
          toUpdateStripDecants: toUpdate
            .filter((u) => u.changedKeys.some((k) => k.toLowerCase().includes('decant')))
            .slice(0, 10),
          toDelete: toDelete.slice(0, 10),
        },
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
