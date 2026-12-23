-- Climbing Logbook records its requests in the shared dataset since v2.146.20.
UPDATE products SET health_sources = json_set(health_sources, '$.requests', json('[{"dataset":"climbing_logbook_requests","name":"Climbing Logbook"}]')) WHERE slug = 'cl';
UPDATE products SET parts = json_set(parts, '$[0].requests', 'climbing_logbook_requests') WHERE slug = 'cl';
