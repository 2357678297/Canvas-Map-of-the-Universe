export function shortAdminModelName(model = {}) {
  const source = String(model.upstreamModel || model.label || model.id || "").trim()
  if (!source) return "未命名模型"

  let name = source.split("/").pop() || source
  const hasImportedHash = /-[a-f0-9]{12}$/i.test(name)
  name = name.replace(/-[a-f0-9]{12}$/i, "")
  if (hasImportedHash && name.includes("-")) name = name.slice(name.indexOf("-") + 1)
  return name || source
}
