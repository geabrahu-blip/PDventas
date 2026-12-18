// Local-only seed script for Firebase Auth + Firestore Emulators (demo-pieldivina).
// Never connects to production.
const PROJECT_ID = 'demo-pieldivina';
const AUTH_URL = 'http://127.0.0.1:9099';
const FIRESTORE_URL = `http://127.0.0.1:8088/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

const toFirestoreValue = (val) => {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFirestoreValue) } };
  }
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
};

const writeDoc = async (collection, id, data) => {
  const fields = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  const res = await fetch(`${FIRESTORE_URL}/${collection}/${id}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer owner',
    },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) {
    throw new Error(`Failed writing ${collection}/${id}: ${res.status} ${await res.text()}`);
  }
};

const createAuthUser = async (email, password, displayName) => {
  const res = await fetch(`${AUTH_URL}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, displayName, returnSecureToken: true }),
  });
  const json = await res.json();
  if (res.ok) return json.localId;
  if (json?.error?.message === 'EMAIL_EXISTS') {
    const signIn = await fetch(`${AUTH_URL}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
    const signInJson = await signIn.json();
    return signInJson.localId;
  }
  throw new Error(`Auth seed failed for ${email}: ${JSON.stringify(json)}`);
};

const run = async () => {
  const adminUid = await createAuthUser('admin@pieldivina.com', 'admin123', 'Admin Demo');
  const sellerUid = await createAuthUser('vendedor@pieldivina.com', 'vendedor123', 'Vendedor Demo');

  await writeDoc('users', adminUid, {
    id: adminUid,
    name: 'Admin Demo',
    username: 'admin',
    email: 'admin@pieldivina.com',
    role: 'admin',
  });
  await writeDoc('users', sellerUid, {
    id: sellerUid,
    name: 'Vendedor Demo',
    username: 'vendedor',
    email: 'vendedor@pieldivina.com',
    role: 'user',
  });

  const now = new Date();
  const today = now.toISOString().split('T')[0];

  const items = [
    {
      id: 'demo-perf-1',
      productId: 'prod-perf-1',
      storeId: 'bodega',
      units: 3,
      name: 'Khamrah',
      brand: 'Lattafa',
      category: 'EDP',
      gender: 'Unisex',
      capacity: '100ml',
      categoryType: 'Perfumes',
      image: '',
      priceBs: 180,
      wholesalePrice: 220,
      sellingPrice: 350,
      hasDecants: true,
      decant5mlEnabled: true,
      decants5ml: 5,
      decant5mlPrice: 40,
      decant10mlEnabled: true,
      decants10ml: 2,
      decant10mlPrice: 75,
      decant30mlEnabled: false,
      decants30ml: 0,
    },
    {
      id: 'demo-perf-decants-only',
      productId: 'prod-perf-2',
      storeId: 'bodega',
      units: 0,
      name: 'Yara Tous (Solo Decants)',
      brand: 'Lattafa',
      category: 'EDP',
      gender: 'Mujer',
      capacity: '100ml',
      categoryType: 'Perfumes',
      image: '',
      priceBs: 160,
      wholesalePrice: 190,
      sellingPrice: 300,
      hasDecants: true,
      decant5mlEnabled: true,
      decants5ml: 4,
      decant5mlPrice: 40,
      decant10mlEnabled: true,
      decants10ml: 0,
      decant10mlPrice: 75,
      decant30mlEnabled: false,
      decants30ml: 0,
    },
    {
      id: 'demo-skin-1',
      productId: 'prod-skin-1',
      storeId: 'bodega',
      units: 8,
      name: 'Serum Vitamina C',
      brand: 'La Roche-Posay',
      category: 'Suero',
      capacity: '30ml',
      categoryType: 'Skincare',
      image: '',
      priceBs: 100,
      wholesalePrice: 130,
      sellingPrice: 250,
    },
    {
      id: 'demo-agotado-1',
      productId: 'prod-agotado-1',
      storeId: 'bodega',
      units: 0,
      name: 'Producto Agotado Demo',
      brand: 'CeraVe',
      category: 'Crema',
      capacity: '50ml',
      categoryType: 'Skincare',
      image: '',
      priceBs: 70,
      wholesalePrice: 90,
      sellingPrice: 150,
    },
  ];

  for (const item of items) {
    await writeDoc('inventory', item.id, item);
    const hasStock = (item.units || 0) > 0 || (item.hasDecants && ((item.decants5ml || 0) > 0 || (item.decants10ml || 0) > 0 || (item.decants30ml || 0) > 0));
    if (hasStock) {
      const { priceBs, wholesalePrice, ...pub } = item;
      await writeDoc('public_catalog', item.id, pub);
    }
  }

  await writeDoc('sales', 'demo-sale-promo', {
    storeId: 'bodega',
    clientName: 'Cliente Demo Promo',
    userId: sellerUid,
    userName: 'Vendedor Demo',
    items: [
      { productId: 'demo-perf-1', name: 'Khamrah', quantity: 2, price: 350, subtotal: 700, variationType: 'sealed', categoryType: 'Perfumes' },
      { productId: 'demo-skin-1', name: 'Serum Vitamina C', quantity: 1, price: 250, subtotal: 250, variationType: 'sealed', categoryType: 'Skincare' },
    ],
    subtotal: 950,
    discount: 150,
    globalDiscount: 150,
    discountPercent: 15.79,
    discountReason: 'Promoción de decants',
    total: 800,
    paymentMethod: 'Cash',
    amountCash: 800,
    amountQR: null,
    date: now.toISOString(),
    timestamp: now.getTime(),
    status: 'PAID',
  });

  await writeDoc('kardex_logs', 'demo-mov-1', {
    productId: 'demo-perf-1',
    productName: 'Khamrah',
    quantity: 3,
    date: today,
    reason: 'Reposición demo inicial',
    timestamp: now.getTime() - 60000,
    type: 'ENTRADA',
    source: 'ADMIN_ADJUST',
    variationType: 'sealed',
    userId: adminUid,
    userName: 'Admin Demo',
    previousValue: 0,
    newValue: 3,
  });

  await writeDoc('kardex_logs', 'demo-pos-1', {
    id: 'demo-pos-1',
    productId: 'demo-perf-1',
    quantity: -1,
    date: today,
    reason: 'Venta POS',
    timestamp: now.getTime() - 30000,
    type: 'SALIDA',
  });

  console.log('Emulator seeded (demo-pieldivina):');
  console.log('  Admin:    admin@pieldivina.com    / admin123');
  console.log('  Vendedor: vendedor@pieldivina.com / vendedor123');
};

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
