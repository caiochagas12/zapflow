import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { BoasVindas } from './components/BoasVindas';
import { Novidades } from './components/Novidades';
import { PrimeiraConta } from './components/PrimeiraConta';
import { DestaqueNaTela } from './components/Destaque';
import './lib/animacoes';
import { instalarUnidadeDaAba } from './lib/unidade-da-aba';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import '@fontsource/ibm-plex-mono/700.css';
import './styles.css';
import './kit.css';

instalarUnidadeDaAba();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    <Novidades />
    <PrimeiraConta />
    <BoasVindas />
    <DestaqueNaTela />
  </React.StrictMode>
);
