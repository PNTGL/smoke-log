// 画面の切り替えだけを持つ（T1）。
const tabs = document.querySelectorAll('.tabbar button');

function showScreen(targetId) {
  for (const tab of tabs) {
    const selected = tab.dataset.target === targetId;
    tab.setAttribute('aria-selected', String(selected));
    document.getElementById(tab.dataset.target).hidden = !selected;
  }
}

for (const tab of tabs) {
  tab.addEventListener('click', () => showScreen(tab.dataset.target));
}
