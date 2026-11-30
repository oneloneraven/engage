# The zone's baseline belongs to the zone stack, which imported these first. Forget them here without destroying anything.

removed {
  from = cloudflare_dns_record.app_caa
  lifecycle {
    destroy = false
  }
}

removed {
  from = cloudflare_zone_dnssec.app
  lifecycle {
    destroy = false
  }
}

removed {
  from = cloudflare_zone_setting.app_min_tls_version
  lifecycle {
    destroy = false
  }
}

removed {
  from = cloudflare_zone_setting.app_always_use_https
  lifecycle {
    destroy = false
  }
}

removed {
  from = cloudflare_zone_setting.app_hsts
  lifecycle {
    destroy = false
  }
}

removed {
  from = cloudflare_ruleset.security_headers
  lifecycle {
    destroy = false
  }
}

removed {
  from = cloudflare_ruleset.app_cache_rules
  lifecycle {
    destroy = false
  }
}
