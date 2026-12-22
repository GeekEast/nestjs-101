import '@backstage/cli/asset-types';
import '@backstage/ui/css/styles.css';
import { createRoot } from 'react-dom/client';
import { createApp } from '@backstage/frontend-defaults';
import { createFrontendPlugin, PageBlueprint } from '@backstage/frontend-plugin-api';
import catalog from '@backstage/plugin-catalog/alpha';
import { navigation } from './navigation';

const portal = createFrontendPlugin({
  pluginId: 'careflow',
  extensions: [
    PageBlueprint.make({
      params: {
        path: '/',
        title: 'Workspace',
        noHeader: true,
        loader: () => import('./Overview').then((m) => <m.Overview />),
      },
    }),
  ],
});
const app = createApp({ features: [catalog, navigation, portal] });
createRoot(document.getElementById('root')!).render(app.createRoot());
