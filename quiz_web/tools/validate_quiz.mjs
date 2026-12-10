import {readFileSync,existsSync} from 'node:fs';
import {resolve,dirname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateQuiz} from '../server.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const file=resolve(process.argv[2]||resolve(root,'quizzes/blank/quiz.json'));
const quiz=JSON.parse(readFileSync(file,'utf8'));
const publicDir=resolve(root,'public');
{
  validateQuiz(quiz);
  let assets=0;
  for(const q of quiz.questions)for(const url of [q.questionImage,q.revealImage,q.video,q.questionVideo,q.revealVideo,...Object.values(q.audio||{})].filter(Boolean)){
    const path=resolve(publicDir,url.replace(/^\//,''));
    if(!url.startsWith('/media/')||!path.startsWith(publicDir+sep)||!existsSync(path))throw Error('Missing or unsafe media: '+url);
    assets++;
  }
  const background=typeof quiz.backgroundMusic==='string'?quiz.backgroundMusic:quiz.backgroundMusic?.src;
  if(background&&!existsSync(resolve(publicDir,background.replace(/^\//,''))))throw Error('Missing background music: '+background);
  if(quiz.theme?.stylesheet&&!existsSync(resolve(publicDir,quiz.theme.stylesheet.replace(/^\//,''))))throw Error('Missing theme: '+quiz.theme.stylesheet);
  console.log(`PASS: ${quiz.id}; ${quiz.topics.length} topics; ${quiz.questions.length} questions; ${assets} media references.`);
}
