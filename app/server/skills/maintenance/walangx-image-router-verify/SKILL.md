---
name: walangx-image-router-verify
description: Inspect and validate the WalAngX GPT-Image2 and Nano Banana 2 supplier routes. Use for route order, configured provider keys, supplier availability, BC or Poyo status, failover readiness, and requests such as "验证图片路由", "检查 Banana 2 渠道", or "Key 是否生效".
---

# WalAngX Image Router Verify

Read the route as one logical frontend model (`image2`) backed by ordered suppliers:

```text
GA -> BC -> SC -> Poyo
```

Read Nano Banana 2 as one logical frontend model (`nano-banana-2`) backed by:

```text
GA -> Poyo
```

## Modes

- Use `inspect` for configured suppliers and effective candidate order.
- Use `probe` for non-generation credential checks. GA and Poyo may return `live_required`; this is inconclusive rather than failed.
- Never claim a configured Key is usable only because the supplier appears in the candidate list.
- Never expose API keys, JWTs, credential fragments, or hashes.
- Never run paid `live` generation without a separate explicit confirmation flow.
- For Poyo, use `gpt-image-2-edit` whenever at least one reference image is present. Use `gpt-image-2` only for text-only generation; do not depend on a separate `referenceMode` flag.
- For Poyo Nano Banana 2, use `nano-banana-2-new` for text-only generation and `nano-banana-2-new-edit` whenever at least one reference image is present.
- For the Poyo `new` family, send `input.prompt`, `input.size`, and `input.resolution`; add up to 14 `input.image_urls` for edit. Do not send `output_format`, which belongs to the Official family.

Interpret `permission_denied` as an upstream Key, account permission, model entitlement, or IP allowlist issue. Interpret a Poyo accepted-task timeout as accepted but unfinished, not as authentication failure.
