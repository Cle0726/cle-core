// The generic rich host and the dedicated chart renderer share a document,
// but must not both claim or retheme the same chart. No window global.
export const activeChartDocuments = new WeakSet<Document>();
export const OWNED_CHART_ATTR = "data-pk-native-chart";
