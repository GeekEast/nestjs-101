import { Sidebar, SidebarItem, SidebarDivider, SidebarSpace } from '@backstage/core-components';
import { NavContentBlueprint } from '@backstage/plugin-app-react';
import { createFrontendModule } from '@backstage/frontend-plugin-api';
import ViewQuilt from '@material-ui/icons/ViewQuilt';
import Search from '@material-ui/icons/Search';
import Apps from '@material-ui/icons/Apps';
import Book from '@material-ui/icons/Book';
import Code from '@material-ui/icons/Code';
import Settings from '@material-ui/icons/Settings';
import AccountTree from '@material-ui/icons/AccountTree';

export const navigation = createFrontendModule({
  pluginId: 'app',
  extensions: [
    NavContentBlueprint.make({
      params: {
        component: () => (
          <Sidebar>
            <SidebarItem icon={ViewQuilt} to="/" text="CareFlow" />
            <SidebarDivider />
            <SidebarItem icon={Search} to="/search" text="Search" />
            <SidebarItem icon={Apps} to="/catalog" text="Catalog" />
            <SidebarItem icon={Code} to="/api-docs" text="APIs" />
            <SidebarItem icon={Book} to="/docs" text="TechDocs" />
            <SidebarItem icon={AccountTree} to="/catalog-graph" text="Graph" />
            <SidebarSpace />
            <SidebarItem icon={Settings} to="/settings" text="Settings" />
          </Sidebar>
        ),
      },
    }),
  ],
});
