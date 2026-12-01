import { HashRouter } from 'react-router-dom'
import AppShell from './views/AppShell'

const Root = (): React.JSX.Element => (
  <HashRouter>
    <AppShell />
  </HashRouter>
)

export default Root
