import {Component} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App';
import {diag,watchErrors} from './diag';
import './style.css';
watchErrors();
// Keep a render error from blanking the whole app; the reload button is always usable.
class ErrorBoundary extends Component{
 constructor(p){super(p);this.state={failed:false}}
 static getDerivedStateFromError(){return {failed:true}}
 componentDidCatch(error,info){
  const component=(info?.componentStack||'').split('\n')[1]?.trim().split(/\s+/)[1]||'';
  diag('render_error',{message:String(error?.message||error).slice(0,120),component});
  console.error('[clipboard] render error:',error?.message||error,(info?.componentStack||'').split('\n').slice(0,4).join(' '));
 }
 render(){
  if(!this.state.failed)return this.props.children;
  return <main className="gate" role="alert"><h1>Something went wrong</h1><p className="mut">Reload to try again. If it keeps happening, sign out and back in.</p><button type="button" className="pri" onClick={()=>location.reload()}>Reload app</button></main>;
 }
}
createRoot(document.getElementById('root')).render(<ErrorBoundary><App/></ErrorBoundary>);
if(import.meta.env.PROD&&'serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('/sw.js').catch(()=>{});
