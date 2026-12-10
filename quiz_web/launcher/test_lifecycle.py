"""Real EXE process lifecycle regressions, isolated from the user's game."""
from pathlib import Path
import subprocess,os,tempfile,urllib.request,time,json,shutil
from build import resolve_node
ROOT=Path(__file__).resolve().parents[1]
NODE=resolve_node()
EXE=Path(os.environ.get('QUIZ_EXE',str(ROOT/'release/Local Party Quiz.exe'))).resolve()
def alive(port):
 try:return urllib.request.urlopen(f'http://127.0.0.1:{port}/api/info',timeout=.4).status==200
 except:return False
def wait(port):
 for _ in range(100):
  if alive(port):return
  time.sleep(.1)
 raise AssertionError('fixture not ready')
with tempfile.TemporaryDirectory(prefix='quiz-lifecycle-') as data:
 env=os.environ.copy();env.update(PORT='8792',QUIZ_DATA_DIR=data,QUIZ_FILE=str(ROOT/'quizzes/blank/quiz.json'));env.pop('QUIZ_LAUNCHER_TOKEN',None)
 legacy=subprocess.Popen([str(NODE),str(ROOT/'server.mjs')],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 try:
  wait(8792)
  r=subprocess.run([str(EXE),'--port=8792','--smoke'],timeout=90)
  assert r.returncode==0,Path(tempfile.gettempdir(),'LocalPartyQuiz-smoke.txt').read_text()
  assert not alive(8792),'Stop left game available'
  assert legacy.poll() is not None,'Legacy process survived migration'
  print('PASS: existing legacy server migrated; reset/replace work; stop and restart really close port')
 finally:
  if legacy.poll() is None:legacy.terminate();legacy.wait(timeout=10)
 unrelated=subprocess.Popen([str(NODE),'-e',"require('http').createServer((q,s)=>s.end('{}')).listen(8793,'127.0.0.1')"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 try:
  wait(8793)
  r=subprocess.run([str(EXE),'--port=8793','--smoke'],timeout=30)
  assert r.returncode!=0,'Must refuse a different service'
  assert alive(8793) and unrelated.poll() is None,'Unrelated service was stopped'
  print('PASS: unrelated service on busy port is not killed')
 finally:unrelated.terminate();unrelated.wait(timeout=10)
