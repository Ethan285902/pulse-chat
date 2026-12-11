async function init() {
  const state = await window.pulseSettings.get();
  const input = document.getElementById('serverURL');
  const mode = document.getElementById('mode');
  input.value = state.serverURL || '';
  input.placeholder = state.defaultURL;
  const labels = {
    default: `Current: Pulse hosted server (${state.defaultURL})`,
    custom: `Current: custom server (${state.serverURL})`,
    local: 'Current: built-in local server on this Mac only',
  };
  mode.textContent = labels[state.mode] || labels.default;

  document.getElementById('saveCustom').addEventListener('click', () => {
    const url = input.value.trim();
    if (url) window.pulseSettings.save({ mode: 'custom', url });
    else window.pulseSettings.save({ mode: 'default' });
  });
  document.getElementById('useDefault').addEventListener('click', () =>
    window.pulseSettings.save({ mode: 'default' }));
  document.getElementById('useLocal').addEventListener('click', () =>
    window.pulseSettings.save({ mode: 'local' }));
}

init();
