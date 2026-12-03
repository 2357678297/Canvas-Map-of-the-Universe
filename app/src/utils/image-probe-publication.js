// Only a successful declared operation is needed to unlock image publication.
export function imageProbeAllowsPublication(operations = [], items = []) {
  return operations.some(operation => items.some(item => item.operation === operation && item.ok === true))
}
