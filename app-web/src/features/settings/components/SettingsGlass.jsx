import React from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectLabel, SelectList, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useLocale } from '../../../shared/lib/locale.js';
import { GlassInput } from '../../../shared/ui/liquid-glass/glass-input';
import { GlassButton } from '../../../shared/ui/liquid-glass/glass-button';
import { Checkbox as GlassCheckbox } from '../../../shared/ui/liquid-glass/controls/Checkbox';
import { Switch as GlassSwitch } from '../../../shared/ui/liquid-glass/controls/Switch';
import { GlassPopupAnchor, GlassPopupSurface, useGlassPopup } from '../../../shared/ui/liquid-glass/glass-popup';

export function SettingsGlassSearch({ value, onChange, label, placeholder, compact = false, onKeyDown }) {
  const { t } = useLocale();
  return <GlassInput type="search" size={compact ? 'md' : 'lg'} value={value} onValueChange={onChange}
    aria-label={label} placeholder={placeholder || `${label}…`} start={<Search size={16} aria-hidden="true" />}
    clearLabel={t('Clear search')} clearable material="tinted" onKeyDown={onKeyDown}
    className={`settings-glass-search bg-neutral-800 text-white${compact ? ' is-compact' : ''}`} inputClassName="settings-glass-search-input" />;
}

export function SettingsGlassInput({ className = '', ...props }) {
  return <GlassInput {...props} size="lg" clearable={false} material="tinted" className={`settings-glass-input bg-neutral-800 text-white ${className}`} inputClassName="settings-glass-native-input" />;
}

export function SettingsGlassButton({ variant, size, className = '', ...props }) {
  return <GlassButton {...props} size="md" material="tinted" pull={false} className={`settings-glass-button bg-neutral-800 text-white ${variant === 'destructive' ? 'is-danger' : ''} ${size?.startsWith('icon') ? 'is-icon' : ''} ${className}`} />;
}

export function SettingsGlassCheckbox({ checked, onCheckedChange, disabled, label }) {
  return <span className="settings-official-checkbox"><GlassCheckbox checked={checked === true} onChange={onCheckedChange} disabled={disabled} label={label} theme="dark" size="sm" /></span>;
}

export function SettingsGlassSwitch({ checked, onCheckedChange, disabled, 'aria-label': label, title, className = '' }) {
  const { t } = useLocale();
  return <span className={`settings-official-switch ${className}`} title={title}>
    <GlassSwitch checked={checked} onChange={onCheckedChange} disabled={disabled} label={label || title || t('Enabled')} theme="dark" size="sm" />
  </span>;
}

export function SettingsGlassSelect({ id, value, options, onChange, disabled, placeholder, header, label, searchable = false, searchLabel, icon }) {
  const [query, setQuery] = React.useState('');
  const popup = useGlassPopup({ matchWidth: true, tempo: 'quick' });
  const choices = options.filter(item => item.id);
  if (value && !choices.some(item => item.id === value)) choices.push({ id: value, label: value });
  return <Select value={value || null} onValueChange={next => { if (next !== null) onChange(next); }} disabled={disabled}>
    <SelectLabel className="settings-glass-sr-only">{label || placeholder}</SelectLabel>
    <SelectTrigger id={id} data-glass-host="" className="settings-glass-select-trigger">
      <GlassPopupAnchor popup={popup} /><span className="settings-glass-select-value">{icon}<SelectValue placeholder={placeholder} /></span><ChevronDown size={16} aria-hidden="true" />
    </SelectTrigger>
    <SelectContent sideOffset={10} data-glass-popup="" data-glass-skip="" className="settings-glass-select-menu">
      <GlassPopupSurface popup={popup} />
      {header && <div className="settings-glass-select-heading">{header}</div>}
      {searchable && <div className="settings-glass-select-search"><SettingsGlassSearch compact label={searchLabel} placeholder={searchLabel} value={query} onChange={setQuery} onKeyDown={event => { if (event.key !== 'Escape' && event.key !== 'Tab' && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') event.stopPropagation(); }} /></div>}
      <SelectList className="settings-glass-select-list">{choices.filter(item => !query || `${item.id} ${typeof item.label === 'string' ? item.label : ''}`.toLowerCase().includes(query.toLowerCase())).map((item, index) => <SelectItem key={item.id} value={item.id} disabled={item.disabled} style={{ '--glass-i': index }} className="settings-glass-select-item">
        <span>{item.label || item.id}</span><Check size={16} aria-hidden="true" style={{ visibility: value === item.id ? 'visible' : 'hidden' }} />
      </SelectItem>)}</SelectList>
    </SelectContent>
  </Select>;
}
