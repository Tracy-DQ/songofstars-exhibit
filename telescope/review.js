'use strict';
(()=>{
 const root=new URL('../',document.currentScript.src);
 const linked=window.parent!==window && new URLSearchParams(location.search).has('linked');
 if (!linked) {
   const button = document.createElement('button');
   button.type = 'button';
   button.className = 'review-dock';
   button.dataset.credits = 'overview';
   const label = document.createElement('span');
   label.className = 'keycap';
   label.textContent = '声明与致谢';
   button.append(label);
   document.body.append(button);
 }
 const dialog=document.createElement('dialog');dialog.className='credits-dialog';dialog.innerHTML='<header><h2>声明与致谢</h2><button type="button" class="credits-close">关闭 ×</button></header><div class="credits-body">正在读取来源资料…</div>';
 document.body.append(dialog);let loaded=false,opener;
 async function openCredits(section){opener=document.activeElement;dialog.showModal();dialog.querySelector('.credits-close').focus();if(!loaded){try{const response=await fetch(new URL('telescope/credits.json',root),{cache:'no-store'});if(!response.ok)throw Error();const data=await response.json();dialog.querySelector('.credits-body').innerHTML=data.html;const license=dialog.querySelector('a[href="./telescope/FONT-LICENSE.txt"]');if(license)license.href=new URL('telescope/FONT-LICENSE.txt',root);loaded=true;}catch{dialog.querySelector('.credits-body').textContent='来源资料暂时未能读取，请关闭后重试。';}}const target=dialog.querySelector('#credit-'+section);if(target)target.scrollIntoView({block:'start'});else dialog.querySelector('.credits-body').scrollTop=0;}
 dialog.querySelector('.credits-close').onclick=()=>dialog.close();dialog.addEventListener('close',()=>opener?.focus());
 for(const name of ['wheel','pointerdown','pointermove','click'])dialog.addEventListener(name,event=>event.stopPropagation());
 window.addEventListener('keydown',event=>{if(!dialog.open)return;event.stopImmediatePropagation();if(event.key==='Escape'){event.preventDefault();dialog.close();}},{capture:true});
 document.addEventListener('click',event=>{const button=event.target.closest('[data-credits]');if(button)openCredits(button.dataset.credits);});

})();
