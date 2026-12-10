using System;
using System.IO;
using System.Diagnostics;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;
using System.Text.RegularExpressions;
class QuizUpdater{
 static string Hash(string path){using(var sha=SHA256.Create())using(var file=File.OpenRead(path))return BitConverter.ToString(sha.ComputeHash(file)).Replace("-","").ToLowerInvariant();}
 static string Full(string path){return Path.GetFullPath(path);}
 static bool Same(string a,string b){return String.Equals(a,b,StringComparison.OrdinalIgnoreCase);}
 static void Replace(string source,string target,string backup){File.Replace(source,target,backup,true);}
 static void Test(){
  string dir=Path.Combine(Path.GetTempPath(),"quiz-updater-test-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(dir);
  try{string source=Path.Combine(dir,"new.exe"),target=Path.Combine(dir,"current.exe"),backup=Path.Combine(dir,"previous.exe");File.WriteAllText(source,"new");File.WriteAllText(target,"old");Replace(source,target,backup);if(File.ReadAllText(target)!="new"||File.ReadAllText(backup)!="old"||File.Exists(source))throw new IOException("Atomic replace failed");File.Replace(backup,target,null,true);if(File.ReadAllText(target)!="old")throw new IOException("Rollback failed");}finally{Directory.Delete(dir,true);}
 }
 [STAThread]static int Main(string[] args){
  if(args.Length==1&&args[0]=="--selftest"){try{Test();return 0;}catch{return 1;}}
  string backup=null,target=null,stage=null;bool replaced=false,started=false;
  try{
   int pid,port;long ticks;
   if(args.Length!=5||!Int32.TryParse(args[0],out pid)||pid<=0||!Int64.TryParse(args[1],out ticks)||!Int32.TryParse(args[4],out port)||port<1||port>65535||!Regex.IsMatch(args[3],@"^[a-f0-9]{64}$"))throw new IOException("Некорректные параметры обновления");
   target=Full(args[2]);stage=Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
   if(!Same(Path.GetDirectoryName(stage),Path.GetDirectoryName(target))||!Regex.IsMatch(Path.GetFileName(stage),@"^\.quiz-update-[a-f0-9]{32}$")||!target.EndsWith(".exe",StringComparison.OrdinalIgnoreCase)||!File.Exists(target))throw new IOException("Неверная папка обновления");
   string source=Path.Combine(stage,"new.exe");if(!File.Exists(source)||Hash(source)!=args[3])throw new IOException("Проверка SHA-256 перед заменой не пройдена");
   try{using(var parent=Process.GetProcessById(pid)){if(parent.StartTime.ToUniversalTime().Ticks==ticks&&!parent.WaitForExit(30000))throw new IOException("Программа не завершилась. Обновление отменено.");}}catch(ArgumentException){}
   // Same directory/volume, original is retained even if the replacement fails.
   if(Hash(source)!=args[3])throw new IOException("Проверка SHA-256 после ожидания не пройдена");
   backup=target+".previous-"+DateTime.Now.ToString("yyyyMMdd-HHmmss")+"-"+Guid.NewGuid().ToString("N").Substring(0,8)+".exe";
   Replace(source,target,backup);replaced=true;
   if(Hash(target)!=args[3])throw new IOException("Новая версия повреждена после замены");
   using(var next=Process.Start(new ProcessStartInfo(target,"--port="+port){UseShellExecute=false,WorkingDirectory=Path.GetDirectoryName(target)})){
    if(next==null)throw new IOException("Не удалось запустить новую версию");
    // Early crash: recover previous executable instead of leaving a broken update.
    if(next.WaitForExit(2500))throw new IOException("Новая версия завершилась при запуске (код "+next.ExitCode+")");
    started=true;
   }
   return 0;
  }catch(Exception ex){
   string detail=ex.Message;
   if(replaced&&!started&&backup!=null&&File.Exists(backup))try{File.Replace(backup,target,null,true);detail+="\nПредыдущая версия восстановлена."; }catch(Exception rollback){detail+="\nРезервная копия: "+backup+"\nОшибка восстановления: "+rollback.Message;}
   MessageBox.Show(detail,"Не удалось обновить квиз",MessageBoxButtons.OK,MessageBoxIcon.Warning);return 1;
  }
 }
}