# Historical Mesa acceptance fixture

`test-frontend-wave-a-mesa.mjs` preserves the original Mesa-only setup and assertions from the Wave A browser test, unchanged except the import paths and isolated teardown. It is historical evidence, not a passing gate for the intentionally removed route. To reproduce on the pre-removal source, use the original command `node scripts/test-frontend-wave-a.mjs` on commit `611293c2657d5c05a49e4c91cc4b4e69bb383a94` in an isolated environment. The active Wave A test keeps customer CRUD and Central assertions intact and checks the current navigation and real replacement workflows.

- Preparação: exact production lane ID `preparo`, real order card, matching status label in Pedidos.
- Fila, Aprovação, Conferência: current lanes; Pendências de arte: individual Arquivos e arte drawer, not an aggregate view.
- Próximas entregas: existing Próximos prazos filter, not the historical dedicated list with remaining item quantities.
- Search: current Pedidos/Produção search and Orçamentos title search, not a cross-entity global search.
- No direct equivalent for the aggregate approval pending action, production-by-category panel, combined Conferência e embalagem shortcut, or the Mesa Ação column. These historical UI expectations were explicitly retired with the route, not silently declared equivalent.
