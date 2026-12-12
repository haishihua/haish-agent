import React, { useId, useState } from 'react';
import { useLocale } from '../../../shared/lib/locale.js';
import { Check, ChevronRight, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { Button } from '../../../shared/ui/settings-elements/ui/button.tsx';
import { SettingsGlassInput as Input } from './SettingsGlass.jsx';
import { Field, FieldLabel, FieldDescription } from '../../../shared/ui/settings-elements/ui/field.tsx';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectLabel, SelectItem } from '../../../shared/ui/settings-elements/ui/select.tsx';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetClose } from '../../../shared/ui/settings-elements/ui/sheet.tsx';
import { Item, ItemContent, ItemDescription, ItemTitle, ItemMedia, ItemActions } from '../../../shared/ui/settings-elements/ui/item.tsx';
import { GlassButton } from '../../../shared/ui/liquid-glass/glass-button';
import { SettingsGlassSearch, SettingsGlassSelect, SettingsGlassSwitch as Switch } from './SettingsGlass.jsx';
import { Badge } from '../../../shared/ui/settings-elements/ui/badge.tsx';
import { SettingsSwipeRow } from './SettingsSwipeRow.jsx';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from '../../../shared/ui/settings-elements/ui/alert-dialog.tsx';


export function FieldRow({ label, hint, children }) {
  const { t } = useLocale();
  const id = useId();
  const child = React.Children.count(children) === 1 && React.isValidElement(children) ? children : null;
  return <Field className="settings-field-modern"><FieldLabel htmlFor={child ? child.props.id || id : undefined}>{t(label)}</FieldLabel>{child ? React.cloneElement(child, { id: child.props.id || id }) : children}{hint && <FieldDescription>{t(hint)}</FieldDescription>}</Field>;
}

export function SecretKeyField({ id, value = '', onChange, configured, disabled, placeholder = 'API key', ...props }) {
  const { t } = useLocale();
  const [visible, setVisible] = useState(false);
  return <div className="settings-secret-modern"><Input {...props} id={id} type={visible ? 'text' : 'password'} value={value} onChange={onChange} disabled={disabled} placeholder={t(configured ? 'Leave blank to keep saved key' : placeholder)} autoComplete="off" spellCheck={false} /><Button type="button" variant="ghost" size="icon-sm" disabled={disabled} aria-label={t(visible ? 'Hide secret' : 'Show secret')} onClick={() => setVisible(!visible)}>{visible ? <EyeOff /> : <Eye />}</Button>{configured && <span className="settings-key-saved"><ShieldCheck size={12} />{t('Saved')}</span>}</div>;
}

export function SettingsMenuSelect({ id, value, options, onChange, disabled = false, placeholder = 'Select', header = '', className = '', label }) {
  const { t } = useLocale();
  const triggerRef = React.useRef(null);
  const [menuTheme, setMenuTheme] = useState(undefined);
  const isWorkflow = className.includes('workflow-');
  const syncMenuTheme = (open) => {
    if (!open || !isWorkflow || !triggerRef.current) return;
    const styles = getComputedStyle(triggerRef.current);
    setMenuTheme(Object.fromEntries(['--workflow-detail-accent', '--workflow-detail-tint', '--workflow-detail-border']
      .map(name => [name, styles.getPropertyValue(name).trim()]).filter(([, value]) => value)));
  };
  // Radix Select reserves the empty value for its placeholder.
  const choices = options.filter(item => item.id);
  if (value && !choices.some(item => item.id === value)) choices.push({ id: value, label: value });
  const items = choices.map(item => <SelectItem key={item.id} value={item.id}>{item.label || item.id}</SelectItem>);
  // header 只是列表顶部的小标题（工作流的「project tools」），无分组语义，所以整段共用一个组。
  const body = header
    ? <SelectGroup><SelectLabel>{header}</SelectLabel>{items}</SelectGroup>
    : items;
  return isWorkflow ? <Select value={value || ''} onValueChange={onChange} onOpenChange={syncMenuTheme} disabled={disabled}><SelectTrigger ref={triggerRef} id={id} className={className ? `w-full ${className}` : 'w-full'}><SelectValue placeholder={t(placeholder)} /></SelectTrigger><SelectContent style={menuTheme} className={isWorkflow ? 'workflow-select-menu' : undefined} position="popper" align="start" sideOffset={4}>{body}</SelectContent></Select> : <SettingsGlassSelect id={id} value={value} options={options} onChange={onChange} disabled={disabled} placeholder={t(placeholder)} header={header} label={label} />;
}

export function SettingsSearch({ value, onChange, label }) {
  return <div className="settings-search-glass-wrap"><SettingsGlassSearch value={value} onChange={onChange} label={label} /></div>;
}

export function SettingsToggleRow({ label, checked, onCheckedChange, disabled = false }) {
  const { t } = useLocale();
  return <div className="settings-toggle-modern"><span>{t(label)}</span><Switch aria-label={t(label)} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} /></div>;
}

export function SettingsRow({ title, description, icon, selected, onOpen, readOnly, badge, enabled, onToggle, busy, onDelete, deleteLabel = 'Delete', status, toggleLabel, toggleTitle, actions }) {
  const { t } = useLocale();
  // 同一节里可能有两行同名 Provider（OpenAI API / OpenAI OAuth）：徽标就是无障碍名的区分位。
  const detail = badge ? ` ${badge}` : '';
  const row = <Item className={`settings-row-modern ${selected ? 'is-selected' : ''}`}>
    <Button variant="ghost" className="settings-row-main" onClick={onOpen} aria-label={`${t(readOnly ? 'View' : 'Edit')} ${title}${detail}`} aria-expanded={selected}>
      <ItemMedia>{icon}</ItemMedia><ItemContent><ItemTitle>{title}{readOnly && <Badge variant="secondary">{t('Built-in')}</Badge>}{badge && <Badge variant="secondary">{badge}</Badge>}</ItemTitle>{description && <ItemDescription>{description}</ItemDescription>}</ItemContent>
      {status && <span className={`settings-row-status ${status.className || ''}`}>{status.className === 'success' && <Check size={12} />}{t(status.label)}</span>}
      {!onToggle && <ChevronRight size={14} className="settings-row-chevron" />}
    </Button>
    {onToggle && <ItemActions>{actions}<Switch aria-label={toggleLabel || `${t('Enable')} ${title}${detail}`} title={toggleTitle} checked={enabled !== false} onCheckedChange={onToggle} disabled={busy} /></ItemActions>}
  </Item>;
  return onDelete ? <SettingsSwipeRow onDelete={onDelete} label={`${t(deleteLabel)} ${title}${detail}`} busy={busy}>{row}</SettingsSwipeRow> : row;
}

export function SettingsSheet({ open, title, onClose, children }) {
  const { t } = useLocale();
  return <Sheet open={open} modal={false} onOpenChange={value => { if (!value) onClose(); }}><SheetContent className="settings-new-editor" aria-describedby={undefined} showCloseButton={false} onInteractOutside={event => event.preventDefault()}><SheetHeader><SheetTitle>{title}</SheetTitle><GlassButton asChild pull={false} className="settings-detail-glass-close size-9! px-0! after:absolute after:-inset-1 [&_svg]:size-5!"><SheetClose aria-label={t('Close editor')}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12" /></svg></SheetClose></GlassButton></SheetHeader>{children}</SheetContent></Sheet>;
}

export function SettingsDeleteDialog({ target, onClose, onConfirm, onToast, label = 'Delete' }) {
  const { t } = useLocale();
  const [busy, setBusy] = useState(false);
  return <AlertDialog open={Boolean(target)} onOpenChange={open => { if (!open && !busy) { onClose(); } }}><AlertDialogContent className="settings-delete-dialog"><AlertDialogHeader><AlertDialogTitle>{t(label)} {target?.title}?</AlertDialogTitle><AlertDialogDescription>{t('This item will be removed from your settings.')}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={busy}>{t('Cancel')}</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={busy} onClick={async event => { event.preventDefault(); setBusy(true); try { if (await onConfirm(target) !== false) onClose(); } catch (failure) { onToast?.('error', String(failure?.message || failure)); } finally { setBusy(false); } }}>{t(busy ? 'Removing…' : label)}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>;
}
