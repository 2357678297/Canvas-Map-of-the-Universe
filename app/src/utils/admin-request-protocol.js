// A protocol owns its adapter, endpoint and templates. Explicitly choosing a
// different protocol must not carry overrides from the previous wire format.
export function selectRequestProtocol(editor, protocolPresetId) {
  return { ...editor, protocolPresetId, adapterId: '', requestPath: '', requestTemplate: null, responseTemplate: null }
}
