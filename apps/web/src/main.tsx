import './style.css';

// Development and the transitional all-portals image share only this dispatcher.
const path = location.pathname.replace(/\/$/, '');
if (path === '/clinician') void import('./clinician/main');
else if (path === '/support') void import('./support/main');
else void import('./patient/main');
