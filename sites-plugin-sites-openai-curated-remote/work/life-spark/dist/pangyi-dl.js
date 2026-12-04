// Keep the GitHub Releases fallback if this site's update manifest is unavailable.
(function(){
  var btn=document.getElementById('pangyi-dl');
  var ver=document.getElementById('pangyi-ver');
  var meta=document.getElementById('pangyi-meta');
  var mirror=document.getElementById('pangyi-mirror');
  if(!btn||!ver||!meta) return;

  function https(url){
    if(typeof url!=='string') return null;
    try {
      var parsed=new URL(url);
      return parsed.protocol==='https:'&&!parsed.username&&!parsed.password ? parsed.href : null;
    } catch (_) { return null; }
  }

  // A relative URL also works on GitHub Pages project paths and local previews.
  fetch('./latest.json',{cache:'no-store'})
    .then(function(r){ if(!r.ok) throw new Error('manifest '+r.status); return r.json(); })
    .then(function(m){
      if(!m||typeof m.version!=='string'||!/^\d+\.\d+\.\d+$/.test(m.version)) return;
      var url=https(m.url);
      if(!url) return;
      btn.href=url;
      btn.setAttribute('download','pangyi-v'+m.version+'.exe');
      btn.removeAttribute('target');
      btn.removeAttribute('rel');
      ver.textContent='v'+m.version;
      var parts=[];
      if(typeof m.released==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(m.released)) parts.push('更新于 '+m.released);
      if(Number.isSafeInteger(m.size)&&m.size>0) parts.push((m.size/1048576).toFixed(1)+' MiB');
      if(typeof m.sha256==='string'&&/^[a-f0-9]{64}$/i.test(m.sha256)) parts.push('SHA256 '+m.sha256);
      meta.textContent=parts.join(' · ');
      meta.hidden=!parts.length;
      var alt=Array.isArray(m.mirrors)&&m.mirrors.map(https).find(function(link){return link&&link!==url;});
      if(mirror&&alt){
        mirror.href=alt;
        mirror.hidden=false;
      }
    })
    .catch(function(){ /* Leave the fallback link available. */ });
})();
