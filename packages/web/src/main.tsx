import { render } from 'preact';
import { App } from './app';
import { registerSw } from './sw-register';
import './styles.css';

render(<App />, document.getElementById('app')!);
registerSw();
