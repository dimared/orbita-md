import {ArrowRight} from '@gravity-ui/icons';
import {Icon} from '@gravity-ui/uikit';

export function Breadcrumbs({projectName, path, onFolder}: {projectName: string; path: string; onFolder: (folder: string) => void}) {
  const parts = path.split('/');
  return <><button className="breadcrumb-link" title="Показать корень проекта" onClick={() => onFolder('')}>{projectName}</button>{parts.map((part, i) => <span className="breadcrumb-part" key={i}><Icon data={ArrowRight} size={12} />{i < parts.length - 1 ? <button className="breadcrumb-link" title="Показать папку в проводнике OrbitaMD" onClick={() => onFolder(parts.slice(0, i + 1).join('/'))}>{part}</button> : <span>{part}</span>}</span>)}</>;
}
