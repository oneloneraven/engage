# Engage answers on three hosts (engage. for the admin app, engage-api. for the public API, engage-app. for the Android app) and never the apex, which carries the Proton mail records.
resource "cloudflare_dns_record" "app_hosts" {
  for_each = toset(["engage", "engage-api", "engage-app"])
  zone_id  = data.cloudflare_zone.app.id
  name     = "${each.key}.${var.app_zone_name}"
  type     = "A"
  content  = "192.0.2.1"
  ttl      = 1
  proxied  = true
  comment  = "Placeholder so the Worker route answers on this hostname; traffic never reaches this IP."

  lifecycle {
    prevent_destroy = true
  }
}

# Renamed from in. (#4): an in-place update, not a delete and re-create.
moved {
  from = cloudflare_dns_record.app_hosts["in"]
  to   = cloudflare_dns_record.app_hosts["engage-api"]
}
