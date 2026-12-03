export function aiEditFunctionKey(workspaceMode = 'single', editMode = 'brush') {
  return workspaceMode === 'compose' ? 'image-compose' : ['brush', 'bbox'].includes(editMode) ? 'image-local-edit' : 'image-edit';
}
export function availableAiEditModels(models = [], route = {}) {
  const byId = new Map(models.filter(model => model && model.active !== false && model.available !== false).map(model => [model.id, model]));
  return (Array.isArray(route.options) ? route.options : []).flatMap(option => {
    const model = byId.get(option.id);
    return model ? [{ ...model, label: option.label || model.label || model.id, shortLabel: model.shortLabel || option.label || model.label || model.id }] : [];
  });
}
export function selectAiEditModelId(requested = '', models = [], route = {}) {
  const options = availableAiEditModels(models, route);
  const exact = options.find(model => model.id.toLowerCase() === String(requested).toLowerCase());
  return exact?.id || options.find(model => model.id === route.modelId)?.id || '';
}
