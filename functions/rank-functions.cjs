const { initializeApp, getApps } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { onDocumentUpdated } = require('firebase-functions/v2/firestore');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
if (!getApps().length) initializeApp();
const db = getFirestore();
const ranks = ['Reseller', 'Dealer Tier 2', 'Dealer Tier 1', 'Distributor'];
const thresholds = [5, 10, 100];

async function promoteMember(uid) {
  const ref = db.collection('users').doc(uid);
  return db.runTransaction(async (tx) => {
    const member = await tx.get(ref);
    if (!member.exists || member.data().role !== 'member') {
      return { rank: null };
    }
    const current = member.data().rank || 'Reseller';
    const currentIndex = ranks.indexOf(current);
    if (currentIndex < 0 || currentIndex === 3) return { rank: current };
    const products = await tx.get(db.collection('products'));
    if (products.empty) return { rank: current };
    const orders = await tx.get(db.collection('orders').where('memberId', '==', uid));
    const counts = new Map(products.docs.map(p => [p.id, 0]));
    for (const order of orders.docs) {
      const data = order.data();
      if (data.status !== 'completed' || !Array.isArray(data.items)) continue;
      for (const item of data.items) {
        if (!item || !counts.has(item.productId) || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) continue;
        counts.set(item.productId, Math.min(100, counts.get(item.productId) + item.quantity));
      }
    }
    let nextIndex = currentIndex;
    while (nextIndex < 3 && [...counts.values()].every(q => q >= thresholds[nextIndex])) nextIndex++;
    if (nextIndex > currentIndex) {
      tx.update(ref, { rank: ranks[nextIndex], rankUpdatedAt: FieldValue.serverTimestamp() });
    }
    return { rank: ranks[nextIndex] };
  });
}

exports.autoPromoteMember = onDocumentUpdated({ document: 'orders/{orderId}', retry: true }, async (event) => {
  const before = event.data?.before.data();
  const after = event.data?.after.data();
  if (!after || before?.status === 'completed' || after.status !== 'completed' || typeof after.memberId !== 'string' || !after.memberId || after.memberId.includes('/')) return;
  await promoteMember(after.memberId);
});

exports.syncMemberRank = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const result = await promoteMember(request.auth.uid);
  if (!result.rank) throw new HttpsError('permission-denied', 'Member account required.');
  return result;
});
