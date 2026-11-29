import {createRoot} from 'react-dom/client';

import '@gravity-ui/uikit/styles/styles.css';
import {App} from './App';
import {BrowserAccess} from './BrowserAccess';
import {migrateBrandStorage} from './brand-storage';
import './styles.css';

migrateBrandStorage();
createRoot(document.getElementById('root')!).render(<BrowserAccess><App /></BrowserAccess>);
