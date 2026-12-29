/**
 * Script appended to an HTML work shown in a tab. The frame keeps its opaque
 * sandbox; the script only reports a scroll offset and two history booleans to
 * the parent, and accepts a one step back / forward request from it.
 *
 * A srcdoc document resolves relative links against the Control UI's own URL, so
 * a plain `href="#part"` would load the whole Control UI inside the frame. Such
 * links move the hash of the work itself; other relative links have no target
 * here and stay put. Links with a scheme keep the browser's behaviour.
 */
export function artifactFrameBridge(scrollY: number): string {
  const y = Math.max(0, Math.min(10_000_000, Number(scrollY) || 0));
  return `<script>(function(){var i=0,m=0,h=false;function r(){parent.postMessage({pinkieNav:{back:i>0,forward:i<m}},'*');}addEventListener('load',function(){scrollTo(0,${y});r();});addEventListener('scroll',function(){parent.postMessage({pinkieScroll:scrollY},'*');},{passive:true});addEventListener('hashchange',function(){if(!h){i+=1;m=i;}h=false;r();});addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[href],area[href]');if(!a||e.defaultPrevented)return;var u=a.getAttribute('href').trim();if(u.charAt(0)==='#'){e.preventDefault();location.hash=u;}else if(!/^([a-z][a-z0-9+.-]*:|\\/\\/)/i.test(u)){e.preventDefault();}});addEventListener('message',function(e){if(e.source!==parent)return;var d=e.data&&e.data.pinkieHistory;if(d===-1&&i>0){i-=1;h=true;history.back();r();}else if(d===1&&i<m){i+=1;h=true;history.forward();r();}});})();</script>`;
}
