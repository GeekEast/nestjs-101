import '../style.css';
import { mount } from '../portal-core/portal';
import Support from './workspace';
mount('support', Support);
document.documentElement.dataset.previewRehearsal = 'support-v2';
