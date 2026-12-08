import { useLocale } from '../../../shared/lib/locale.js';
import React from 'react';
import { NAVIGATION_ICONS } from './NavigationIcons.jsx';

const NAV_TABS = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'agents', label: 'Agents' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'reports', label: 'Reports' },
  { id: 'system', label: 'System' },
];

export function BottomNav({ active, onChange }) {
  const { t } = useLocale();
  return (
    <div className="app-bottomnav">
      {NAV_TABS.map((tab) => (
        <button
          key={tab.id}
          type="button"
          className={`nav-item ${active === tab.id ? 'active' : ''}`}
          onClick={() => onChange(tab.id)}
        >
          <span className="nav-icon">{NAVIGATION_ICONS[tab.id]}</span>
          <span>{t(tab.label)}</span>
        </button>
      ))}
    </div>
  );
}

export function TabPlaceholder({ name }) {
  const { t } = useLocale();
  return (
    <div className="tab-placeholder">
      <div className="ph-title">{t(name).toUpperCase()}</div>
      <div className="ph-sub">{t('Coming soon')}</div>
    </div>
  );
}
