import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/dashboard.css';
import './styles/controls.css';
import './styles/environment.css';

// HTML의 root 요소에 대시보드를 연결한다.
createRoot(document.getElementById('root')).render(<App />);
