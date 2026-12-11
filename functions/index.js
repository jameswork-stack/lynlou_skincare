const { setGlobalOptions } = require("firebase-functions");

setGlobalOptions({ maxInstances: 10 });

// IMPORT AUTOMATIC RANK PROMOTION FUNCTIONS

const rankFunctions = require("./rank-functions.cjs");

// AUTOMATIC PROMOTION AFTER ORDER COMPLETION

exports.autoPromoteMember =
  rankFunctions.autoPromoteMember;

// CHECK MEMBER RANK AND COMPLETED PURCHASES

exports.syncMemberRank =
  rankFunctions.syncMemberRank;