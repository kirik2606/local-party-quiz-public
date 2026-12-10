const main=document.querySelector('#app');
if(location.pathname==='/tv'){
 let scheduled=false;
 function fit(){scheduled=false;const header=document.querySelector('header');const top=header.getBoundingClientRect().height;const width=1280;main.style.width=width+'px';main.style.height='auto';main.style.maxHeight='none';const natural=Math.max(1,main.scrollHeight);const scale=Math.min(innerWidth/width,(innerHeight-top-4)/natural,1.5);main.style.transform='translateX(-50%) scale('+scale+')';main.style.left='50%';main.style.top=top+'px';}
 function queue(){if(!scheduled){scheduled=true;requestAnimationFrame(fit)}}
 new ResizeObserver(queue).observe(main);new MutationObserver(queue).observe(main,{childList:true,subtree:true});addEventListener('resize',queue);document.addEventListener('load',queue,true);queue();
}
