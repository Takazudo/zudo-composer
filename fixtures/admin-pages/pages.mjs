// Add these exports to the example host's public package map.
export const adminPages = /** @type {const} */ ([
  { id: "inventory", label: "Inventory", icon: "layers", prefix: "/inventory", module: "example/inventory", permissions: ["stock.read"] },
  { id: "reports", label: "Reports", icon: "files", prefix: "/reports", module: "example/reports", permissions: ["reports.read"] },
]);
