import React from 'react';
import { Globe, Check } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectLabel, SelectList, SelectTrigger } from '@ui-sdk/react/select';
import { GlassPopupAnchor, GlassPopupSurface, useGlassPopup } from '../../../shared/ui/liquid-glass/glass-popup';
import { useLocale } from '../../../shared/lib/locale.js';
import './language-menu.css';

export function LanguageMenu() {
  const { locale, setLocale, t } = useLocale();
  const popup = useGlassPopup({ matchWidth: false, tempo: 'quick' });
  return <Select value={locale} onValueChange={value => { if (value === 'zh' || value === 'en') setLocale(value); }}>
    <SelectLabel className="language-select-label">{t('Language')}</SelectLabel>
    <SelectTrigger data-glass-host="" className="topbar-language language-glass-trigger" aria-label={t('Language')}>
      <GlassPopupAnchor popup={popup} />
      <Globe size={18} aria-hidden="true" />
      <span className="language-reveal" aria-hidden="true"><span>中 / EN</span></span>
    </SelectTrigger>
    <SelectContent data-glass-popup="" data-glass-skip="" sideOffset={10} className="language-menu language-glass-menu">
      <GlassPopupSurface popup={popup} />
      <SelectList className="language-glass-list">
        {[['zh', '中文'], ['en', 'English']].map(([value, label], index) => <SelectItem key={value} value={value} style={{ '--glass-i': index }} className="language-menu-item">
          <span lang={value === 'zh' ? 'zh-CN' : 'en'}>{label}</span>
          <Check size={17} aria-hidden="true" style={{ visibility: locale === value ? 'visible' : 'hidden' }} />
        </SelectItem>)}
      </SelectList>
    </SelectContent>
  </Select>;
}
