import { translate as uiText, uiFormat, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import React, { useEffect, useRef, useState } from 'react';
import { Check, FileArchive, LoaderCircle, Sparkles, X } from 'lucide-react';
import { Button } from '../../../shared/ui/settings-elements/ui/button.tsx';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../../../shared/ui/settings-elements/ui/dialog.tsx';
import { FileUpload, FileUploadDropzone, FileUploadTrigger, FileUploadList, FileUploadItem, FileUploadItemPreview, FileUploadItemMetadata, FileUploadItemDelete } from '../../../shared/ui/settings-elements/dice-ui/file-upload.tsx';
import { parseSkillPackage, SKILL_PACKAGE_MAX_SIZE, validateSkillPackageFile } from '../model/skill-package.js';
import { ErrorState } from '../../../shared/ui/agent-elements/ErrorState.jsx';

export function SkillUpload({ installedSkills, destination, onInstall, onClose, onToast }) {
  useUiLocale();
  const [files, setFiles] = useState([]);
  const [skill, setSkill] = useState(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [installing, setInstalling] = useState(false);
  const sequence = useRef(0);
  useEffect(() => () => { sequence.current++; }, []);
  const selectFiles = async (next) => {
    const request = ++sequence.current;
    setFiles(next); setSkill(null); setError(''); setReading(Boolean(next.length));
    if (!next.length) return;
    try {
      const bytes = new Uint8Array(await next[0].arrayBuffer());
      if (request !== sequence.current) return;
      const parsed = parseSkillPackage(bytes, next[0].name);
      if (installedSkills.some(item => item.name === parsed.name)) throw new Error(uiFormat('{name} is already installed.', { name: parsed.name }));
      setSkill(parsed);
    } catch (failure) { if (request === sequence.current) setError(failure.message); }
    finally { if (request === sequence.current) setReading(false); }
  };
  return <Dialog open onOpenChange={open => { if (!open && !installing) onClose(); }}>
    <DialogContent className="skill-upload-dialog" aria-describedby={undefined} showCloseButton={!installing}>
      <DialogHeader><DialogTitle>{uiText("Install skill")}</DialogTitle></DialogHeader>
      {destination && <p className="settings-skill-install-destination">{uiText("Install to")} {destination}{uiText(". Installation enables this skill; enablement is shared by name across projects.")}</p>}
      <FileUpload disabled={installing} value={files} onValueChange={selectFiles} accept=".zip,.skill,.ZIP,.SKILL" maxFiles={1} maxSize={SKILL_PACKAGE_MAX_SIZE} label={uiText("Skill package")} onFileValidate={validateSkillPackageFile} onFileReject={(_, message) => setError(message)}>
        {!files.length && <FileUploadDropzone className="skill-dropzone">
          <span className="skill-dropzone-icon"><FileArchive size={24} /></span>
          <strong>{uiText("Drop a skill package here")}</strong>
          <span className="skill-package-formats">{uiText(".zip / .skill · up to 20 MB")}</span>
          <FileUploadTrigger asChild><Button variant="outline" size="sm">{uiText("Choose file")}</Button></FileUploadTrigger>
        </FileUploadDropzone>}
        <FileUploadList>{files.map(file => <FileUploadItem key={`${file.name}-${file.lastModified}`} value={file} className="skill-upload-file">
          <FileUploadItemPreview />
          <FileUploadItemMetadata />
          <FileUploadItemDelete asChild><Button variant="ghost" size="icon-sm" aria-label={uiText("Remove package")}><X size={15} /></Button></FileUploadItemDelete>
        </FileUploadItem>)}</FileUploadList>
      </FileUpload>
      {reading && <div className="skill-reading" role="status"><LoaderCircle size={15} className="spin" />{uiText("Reading package…")}</div>}
      {skill && <div className="skill-package-result" role="status"><Sparkles size={20} /><div><strong>{skill.name}</strong><p>{skill.description}</p></div><Check size={16} /></div>}
      {error && <ErrorState variant="inline" detail={error} />}
      <DialogFooter><Button variant="ghost" size="sm" onClick={onClose} disabled={installing}>{uiText("Cancel")}</Button><Button size="sm" disabled={!skill || reading || installing || Boolean(error)} onClick={async () => { setInstalling(true); try { if (await onInstall(skill, files[0]) !== false) onClose(); } catch (failure) { onToast?.('error', String(failure?.message || failure)); } finally { setInstalling(false); } }}>{installing ? uiText("Installing…") : uiText("Install")}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
