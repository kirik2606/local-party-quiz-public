using System.Management;using System.Runtime.InteropServices;using System.Reflection;
using System;using System.IO;using System.IO.Compression;using System.Diagnostics;using System.Windows.Forms;using System.Net;using System.Text;using System.Web.Script.Serialization;using System.Collections.Generic;using System.Threading;using System.Security.Cryptography;using System.Text.RegularExpressions;
class QuizApp:Form{
 static string BaseDir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"LocalPartyQuiz");
 static string Runtime=Path.Combine(BaseDir,"runtime","BUILD_TAG");
 const string BuildVersion="RELEASE_VERSION_TAG", RepoUrl="https://github.com/kirik2606/local-party-quiz-public", ReleaseApi="https://api.github.com/repos/kirik2606/local-party-quiz-public/releases/latest", ArchiveName="local-party-quiz-windows-x64.zip";
 Label updateStatus=new Label();Button checkUpdateButton,downloadUpdateButton;string availableTag=null,preparedTag=null,preparedDir=null,preparedHash=null;bool checkingUpdate=false,downloadingUpdate=false,updateHandoff=false,updateIdle=false;
 ComboBox modeSelect=new ComboBox();Label modeHelp=new Label();bool updatingMode=false;
 Process child;bool editorMode=false;Dictionary<string,Button> controlsByName=new Dictionary<string,Button>();string token=Guid.NewGuid().ToString("N"),baseUrl;int port;Label status=new Label();Label addresses=new Label();Label gameStatus=new Label();Label progressLabel=new Label();ProgressBar progress=new ProgressBar();ListView scores=new ListView();System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer();
 public QuizApp(int p){port=p;baseUrl="http://127.0.0.1:"+port;Text="Локальный квиз — управление";Width=800;Height=960;MinimumSize=new System.Drawing.Size(720,620);AutoScaleMode=AutoScaleMode.Dpi;StartPosition=FormStartPosition.CenterScreen;BackColor=System.Drawing.Color.FromArgb(11,39,36);ForeColor=System.Drawing.Color.FromArgb(255,242,207);Font=new System.Drawing.Font("Segoe UI",11);var panel=new FlowLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(24),FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true};Controls.Add(panel);panel.Controls.Add(new Label{Text="Квиз на вашем компьютере",Font=new System.Drawing.Font("Segoe UI",20,System.Drawing.FontStyle.Bold),AutoSize=true});status.AutoSize=true;status.Text="Подготовка…";panel.Controls.Add(status);var updates=new FlowLayoutPanel{Width=690,Height=88,WrapContents=true,Margin=new Padding(0,4,0,4)};updateStatus.Width=660;updateStatus.Height=28;updateStatus.Text="Версия: "+BuildVersion;updates.Controls.Add(updateStatus);Add(updates,"Проверить обновления",delegate{CheckUpdates();});checkUpdateButton=controlsByName["Проверить обновления"];Add(updates,"Скачать обновление",delegate{DownloadUpdate();});downloadUpdateButton=controlsByName["Скачать обновление"];downloadUpdateButton.Enabled=false;Add(updates,"Все релизы",delegate{OpenReleaseUrl(RepoUrl+"/releases");});addresses.Width=570;addresses.Height=75;panel.Controls.Add(addresses);
 var modeRow=new FlowLayoutPanel{Width=660,Height=48,Margin=new Padding(0,4,0,0)};
 modeRow.Controls.Add(new Label{Text="Режим:",AutoSize=true,Margin=new Padding(4,12,10,0)});
 modeSelect.DropDownStyle=ComboBoxStyle.DropDownList;modeSelect.Width=190;modeSelect.Margin=new Padding(0,8,12,0);
 modeSelect.Items.AddRange(new object[]{"С ведущим","Без ведущего"});modeSelect.SelectedIndex=0;
 modeSelect.SelectedIndexChanged+=delegate{if(!updatingMode)try{SelectMode(modeSelect.SelectedIndex==1?"automatic":"hosted");}catch(Exception e){MessageBox.Show(this,e.Message,"Режим игры");RefreshStatus();}};
 modeRow.Controls.Add(modeSelect);Add(modeRow,"Начать автоигру",delegate{AutoStart();});panel.Controls.Add(modeRow);
 modeHelp.Width=660;modeHelp.Height=50;modeHelp.Text="После запуска сервера выберите режим игры.";panel.Controls.Add(modeHelp);
 panel.Controls.Add(new Label{Text="Состояние игры",Font=new System.Drawing.Font("Segoe UI",15,System.Drawing.FontStyle.Bold),AutoSize=true,Margin=new Padding(3,14,3,6)});gameStatus.Width=660;gameStatus.Height=175;gameStatus.Text="Нет данных";panel.Controls.Add(gameStatus);progressLabel.Width=660;progressLabel.Height=26;panel.Controls.Add(progressLabel);progress.Width=660;progress.Height=18;panel.Controls.Add(progress);scores.Width=660;scores.Height=150;scores.View=View.Details;scores.FullRowSelect=true;scores.GridLines=true;scores.Columns.Add("Участник",320);scores.Columns.Add("Очки",120);scores.Columns.Add("Связь",150);panel.Controls.Add(scores);var row=new FlowLayoutPanel{Width=660,Height=180};panel.Controls.Add(row);panel.Controls.SetChildIndex(row,panel.Controls.GetChildIndex(modeRow));Add(row,"Запустить игру",delegate{StartServer();});Add(row,"Редактор игры",delegate{Open("/editor");});Add(row,"Открыть телевизор",delegate{Open("/tv");});Add(row,"Пульт ведущего",delegate{Open("/host");});Add(row,"Игроки",delegate{Open("/play");});Add(row,"Остановить игру",delegate{StopServer();});Add(row,"Заменить ведущего",delegate{Admin("replace");});Add(row,"Сбросить сессию",delegate{if(MessageBox.Show("Очки, участники, ведущий и ход раундов будут сброшены. Вопросы, оформление, медиа и черновик сохранятся. Начать новую сессию?","Новая сессия",MessageBoxButtons.YesNo)==DialogResult.Yes)Admin("reset");});Add(row,"Проверить ПК",delegate{MessageBox.Show(CheckPc(),"Проверка компьютера");});Add(row,"Компоненты Windows",delegate{Downloads();});panel.Controls.Add(new Label{Width=570,Height=70,Text="Все устройства подключите к одной сети Wi-Fi.\nОткройте экран телевизора. Игроки подключаются по QR-коду.\nДанные игры сохраняются при закрытии приложения."});panel.Controls.Add(updates);timer.Interval=2000;timer.Tick+=delegate{RefreshStatus();};Shown+=delegate{try{RefreshStatus();timer.Start();CheckUpdates();}catch(Exception e){status.Text=e.Message;Log(e.ToString());}};FormClosing+=delegate(object sender,FormClosingEventArgs closing){if(downloadingUpdate&&!updateHandoff){closing.Cancel=true;MessageBox.Show(this,"Дождитесь окончания скачивания обновления.","Обновление");return;}if(!updateHandoff)DiscardPrepared();timer.Stop();try{if(child!=null&&!child.HasExited)StopServer();}catch(Exception e){Log(e.ToString());}timer.Stop();};}
 void Add(Control p,string title,Action action){var b=new Button{Text=title,Width=180,Height=40,BackColor=System.Drawing.Color.FromArgb(244,203,120),ForeColor=System.Drawing.Color.FromArgb(11,39,36),FlatStyle=FlatStyle.Flat};b.Click+=delegate{try{action();}catch(Exception e){MessageBox.Show(e.Message,"Квиз");}};p.Controls.Add(b);controlsByName[title]=b;}
 static void Extract(){
 var marker=Path.Combine(Runtime,".complete");if(File.Exists(marker)&&File.Exists(Path.Combine(Runtime,"node.exe"))&&File.Exists(Path.Combine(Runtime,"server.mjs")))return;
 Directory.CreateDirectory(Runtime);using(var stream=typeof(QuizApp).Assembly.GetManifestResourceStream("payload.zip"))using(var archive=new ZipArchive(stream,ZipArchiveMode.Read)){
 foreach(var entry in archive.Entries){var target=Path.GetFullPath(Path.Combine(Runtime,entry.FullName));if(!target.StartsWith(Path.GetFullPath(Runtime)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new IOException("Invalid archive path");if(entry.FullName.EndsWith("/")){Directory.CreateDirectory(target);continue;}Directory.CreateDirectory(Path.GetDirectoryName(target));entry.ExtractToFile(target,true);}}
 File.WriteAllText(marker,"ready");
 }
 string OwnerFile {get{return Path.Combine(BaseDir,"data","local-party-quiz",port.ToString(),"owner.json");}}
 [DllImport("iphlpapi.dll")]static extern uint GetExtendedTcpTable(IntPtr table,ref int size,bool sort,int family,int type,uint reserved);
 int Listener(){int size=0;GetExtendedTcpTable(IntPtr.Zero,ref size,false,2,3,0);var buf=Marshal.AllocHGlobal(size);try{if(GetExtendedTcpTable(buf,ref size,false,2,3,0)!=0)throw new IOException("Cannot read listening ports");int count=Marshal.ReadInt32(buf);for(int i=0;i<count;i++){var row=IntPtr.Add(buf,4+24*i);int raw=Marshal.ReadInt32(row,8);int local=(ushort)IPAddress.NetworkToHostOrder((short)raw);if(local==port)return Marshal.ReadInt32(row,20);}return 0;}finally{Marshal.FreeHGlobal(buf);}}
 string TrustedScript(int pid){try{using(var search=new ManagementObjectSearcher("SELECT CommandLine FROM Win32_Process WHERE ProcessId="+pid)){foreach(ManagementObject obj in search.Get()){var cmd=Convert.ToString(obj["CommandLine"]);var legacy=Path.Combine(Directory.GetParent(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location)).FullName,"server.mjs");if(cmd.IndexOf(legacy,StringComparison.OrdinalIgnoreCase)>=0)return legacy;var cache=Path.Combine(BaseDir,"runtime")+Path.DirectorySeparatorChar;int start=cmd.IndexOf(cache,StringComparison.OrdinalIgnoreCase);if(start>=0){int end=cmd.IndexOf("server.mjs",start,StringComparison.OrdinalIgnoreCase);if(end>start)return cmd.Substring(start,end-start+10);}}}}catch{}return null;}
 void Log(string text){Directory.CreateDirectory(BaseDir);File.AppendAllText(Path.Combine(BaseDir,"launcher.log"),DateTime.Now.ToString("s")+" "+text+Environment.NewLine);}
 class TimedWebClient:WebClient{protected override WebRequest GetWebRequest(Uri address){var r=base.GetWebRequest(address);r.Timeout=1200;return r;}}
 string Call(string route,string data=null){using(var w=new TimedWebClient()){w.Encoding=Encoding.UTF8;w.Headers["x-launcher-token"]=token;if(data==null)return w.DownloadString(baseUrl+route);w.Headers[HttpRequestHeader.ContentType]="application/json";return w.UploadString(baseUrl+route,"POST",data);}}

 static bool ParseBuild(string tag,out int run,out int attempt){
  run=0;attempt=0;if(String.IsNullOrEmpty(tag))return false;
  var parts=tag.Split('-');return parts.Length==3&&parts[0]=="build"&&Int32.TryParse(parts[1],out run)&&Int32.TryParse(parts[2],out attempt)&&run>0&&attempt>0&&tag=="build-"+run+"-"+attempt;
 }
 static bool NewerBuild(string current,string latest){
  int cr,ca,lr,la;if(!ParseBuild(latest,out lr,out la))return false;
  if(!ParseBuild(current,out cr,out ca))return true;
  return lr>cr||(lr==cr&&la>ca);
 }
 static string PublishedTag(string json){
  var d=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(json);
  if(d==null||Flag(d,"draft")||Flag(d,"prerelease")||!d.ContainsKey("tag_name")||!d.ContainsKey("assets"))return null;
  string tag=Convert.ToString(d["tag_name"]);int run,attempt;if(!ParseBuild(tag,out run,out attempt))return null;
  var assets=d["assets"] as System.Collections.IList;if(assets==null)return null;bool archive=false,checksum=false;
  foreach(var item in assets){
   var asset=item as Dictionary<string,object>;if(asset==null||!asset.ContainsKey("name")||!asset.ContainsKey("state")||Convert.ToString(asset["state"])!="uploaded"||!asset.ContainsKey("size")||Convert.ToInt64(asset["size"])<=0)continue;
   string name=Convert.ToString(asset["name"]);
   if(name==ArchiveName)archive=true;if(name==ArchiveName+".sha256")checksum=true;
  }
  return archive&&checksum?tag:null;
 }
 static string ReadLatestRelease(){
  ServicePointManager.SecurityProtocol|=SecurityProtocolType.Tls12;
  var req=(HttpWebRequest)WebRequest.Create(ReleaseApi);req.UserAgent="LocalPartyQuiz/"+BuildVersion;req.Accept="application/vnd.github+json";req.Timeout=6000;req.ReadWriteTimeout=6000;req.AllowAutoRedirect=false;
  using(var response=(HttpWebResponse)req.GetResponse())using(var stream=response.GetResponseStream())using(var reader=new StreamReader(stream,Encoding.UTF8)){
   var buffer=new char[4096];var json=new StringBuilder();int count;while((count=reader.Read(buffer,0,buffer.Length))>0){if(json.Length+count>1024*1024)throw new IOException("Слишком большой ответ GitHub");json.Append(buffer,0,count);}
   return PublishedTag(json.ToString());
  }
 }
 void CheckUpdates(){
  if(checkingUpdate||downloadingUpdate)return;checkingUpdate=true;availableTag=null;checkUpdateButton.Enabled=false;downloadUpdateButton.Enabled=false;updateStatus.Text="Версия: "+BuildVersion+" · проверка обновлений…";
  ThreadPool.QueueUserWorkItem(delegate{
   string latest=null,error=null;
   try{latest=ReadLatestRelease();if(latest==null)error="Нет подходящего опубликованного релиза";}
   catch(WebException ex){var response=ex.Response as HttpWebResponse;error=response!=null&&response.StatusCode==HttpStatusCode.NotFound?"Репозиторий пока недоступен или закрыт":"GitHub недоступен. Повторите проверку позже";if(response!=null)response.Dispose();}
   catch(Exception){error="Не удалось проверить обновления";}
   try{if(IsDisposed||Disposing)return;BeginInvoke((Action)delegate{
    if(IsDisposed||Disposing)return;checkingUpdate=false;checkUpdateButton.Enabled=true;
    if(error!=null){updateStatus.Text="Версия: "+BuildVersion+" · "+error;return;}
    if(NewerBuild(BuildVersion,latest)){if(preparedTag!=null&&preparedTag!=latest)DiscardPrepared();availableTag=latest;updateStatus.Text="Версия: "+BuildVersion+" · доступен "+latest;RefreshUpdateButton();}
    else{DiscardPrepared();updateStatus.Text="Версия: "+BuildVersion+" · актуальная версия";RefreshUpdateButton();}
   });}catch(InvalidOperationException){}
  });
 }
 static void OpenReleaseUrl(string url){Process.Start(new ProcessStartInfo(url){UseShellExecute=true});}

 static string FileSha256(string path){using(var sha=SHA256.Create())using(var stream=File.OpenRead(path))return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();}
 static string ParseChecksum(string text,string filename){
  var m=Regex.Match(text.Trim(),@"^([a-fA-F0-9]{64})[ \t]+\*?"+Regex.Escape(filename)+@"$");
  if(!m.Success)throw new IOException("Некорректная контрольная сумма");return m.Groups[1].Value.ToLowerInvariant();
 }
 static bool TrustedDownloadUri(Uri uri){
  return uri!=null&&uri.Scheme=="https"&&uri.IsDefaultPort&&String.IsNullOrEmpty(uri.UserInfo)&&(uri.Host=="github.com"||uri.Host=="release-assets.githubusercontent.com"||uri.Host=="objects.githubusercontent.com"||uri.Host=="github-releases.githubusercontent.com");
 }
 static HttpWebResponse OpenAsset(string url){
  ServicePointManager.SecurityProtocol|=SecurityProtocolType.Tls12;Uri uri=new Uri(url);
  for(int n=0;n<6;n++){
   if(!TrustedDownloadUri(uri))throw new IOException("Недоверенный адрес скачивания");
   var req=(HttpWebRequest)WebRequest.Create(uri);req.UserAgent="LocalPartyQuiz/"+BuildVersion;req.Timeout=15000;req.ReadWriteTimeout=20000;req.AllowAutoRedirect=false;
   var response=(HttpWebResponse)req.GetResponse();
   int status=(int)response.StatusCode;if(status==200)return response;
   string next=response.Headers["Location"];response.Dispose();
   if(status<300||status>=400||String.IsNullOrEmpty(next))throw new IOException("GitHub вернул неожиданный ответ");
   uri=new Uri(uri,next);
  }
  throw new IOException("Слишком много перенаправлений");
 }
 static void DownloadAsset(string url,string path,long limit,Action<long,long> progress){
  using(var response=OpenAsset(url))using(var stream=response.GetResponseStream())using(var output=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
   long total=response.ContentLength,done=0;if(total>limit||total==0)throw new IOException("Недопустимый размер файла обновления");
   var buffer=new byte[128*1024];int count;long last=0;
   while((count=stream.Read(buffer,0,buffer.Length))>0){done+=count;if(done>limit)throw new IOException("Файл обновления слишком большой");output.Write(buffer,0,count);if(progress!=null&&done-last>=1024*1024){last=done;progress(done,total);}}
   if(done==0||(total>=0&&done!=total))throw new IOException("Загрузка прервана");if(progress!=null)progress(done,total);
  }
 }
 static ZipArchiveEntry ExactEntry(ZipArchive zip,string name,long limit){
  ZipArchiveEntry found=null;foreach(var entry in zip.Entries)if(String.Equals(entry.FullName,name,StringComparison.Ordinal)){if(found!=null)throw new IOException("Повтор файла в архиве");found=entry;}
  if(found==null||found.Length<=0||found.Length>limit)throw new IOException("Нет файла или неверный размер: "+name);return found;
 }
 static string ExtractVerifiedUpdate(string archive,string destination,string tag){
  const long maxExe=512L*1024*1024;
  using(var zip=ZipFile.OpenRead(archive)){
   var meta=ExactEntry(zip,"build-info.json",65536);Dictionary<string,object> d;
   using(var reader=new StreamReader(meta.Open(),Encoding.UTF8))d=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(reader.ReadToEnd());
   if(d==null||!d.ContainsKey("releaseVersion")||Convert.ToString(d["releaseVersion"])!=tag||!d.ContainsKey("exeBytes")||!d.ContainsKey("exeSha256"))throw new IOException("Версия архива не совпадает с релизом");
   var exe=ExactEntry(zip,"Local Party Quiz.exe",maxExe);string expected=Convert.ToString(d["exeSha256"]).ToLowerInvariant();
   if(!Regex.IsMatch(expected,@"^[a-f0-9]{64}$")||Convert.ToInt64(d["exeBytes"])!=exe.Length)throw new IOException("Некорректные данные EXE");
   var sums=ExactEntry(zip,"SHA256SUMS.txt",4096);using(var reader=new StreamReader(sums.Open(),Encoding.UTF8))if(ParseChecksum(reader.ReadToEnd(),"Local Party Quiz.exe")!=expected)throw new IOException("Контрольные суммы EXE не совпадают");
   long done=0;using(var input=exe.Open())using(var output=new FileStream(destination,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
    var buf=new byte[128*1024];int n;while((n=input.Read(buf,0,buf.Length))>0){done+=n;if(done>exe.Length)throw new IOException("Неверный размер EXE");output.Write(buf,0,n);}if(done!=exe.Length)throw new IOException("EXE повреждён");
   }
   if(FileSha256(destination)!=expected)throw new IOException("Контрольная сумма EXE не совпадает");
   using(var file=File.OpenRead(destination)){if(file.ReadByte()!=77||file.ReadByte()!=90)throw new IOException("Файл не является Windows EXE");}
   return expected;
  }
 }
 void DiscardPrepared(){
  string dir=preparedDir;preparedDir=null;preparedTag=null;preparedHash=null;
  if(dir!=null)try{Directory.Delete(dir,true);}catch(Exception ex){Log("Update cleanup: "+ex.Message);}
 }
 bool CanInstall(){if(downloadingUpdate||(child!=null&&!child.HasExited)||Listener()!=0)return false;using(var current=Process.GetCurrentProcess()){string target=Assembly.GetExecutingAssembly().Location;foreach(var process in Process.GetProcessesByName(current.ProcessName)){using(process){if(process.Id==current.Id)continue;try{if(String.Equals(process.MainModule.FileName,target,StringComparison.OrdinalIgnoreCase))return false;}catch(System.ComponentModel.Win32Exception){return false;}catch(InvalidOperationException){}}}}return true;}
 void RefreshUpdateButton(){
  if(downloadUpdateButton==null)return;downloadUpdateButton.Text=preparedTag!=null?"Установить обновление":"Скачать обновление";
  downloadUpdateButton.Enabled=!checkingUpdate&&!downloadingUpdate&&updateIdle&&availableTag!=null;
  checkUpdateButton.Enabled=!checkingUpdate&&!downloadingUpdate;
 }
 void DownloadUpdate(){
  int run,attempt;if(!ParseBuild(availableTag,out run,out attempt)||!NewerBuild(BuildVersion,availableTag))return;
  if(!CanInstall()){MessageBox.Show(this,"Остановите игру, закройте редактор и другие окна этой версии перед обновлением.","Обновление");return;}
  if(preparedTag==availableTag&&preparedDir!=null){ConfirmInstall();return;}
  string tag=availableTag;
  if(MessageBox.Show(this,"Скачать версию "+tag+" с GitHub? Текущая программа останется без изменений. После проверки файла потребуется отдельное подтверждение установки.","1 из 2 · Скачать обновление",MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes)return;
  if(!CanInstall())return;
  DiscardPrepared();string target=Assembly.GetExecutingAssembly().Location;
  string dir=Path.Combine(Path.GetDirectoryName(target),".quiz-update-"+Guid.NewGuid().ToString("N"));
  Directory.CreateDirectory(dir);downloadingUpdate=true;RefreshUpdateButton();UpdateButtons(false,false);updateStatus.Text="Скачивание "+tag+"…";
  ThreadPool.QueueUserWorkItem(delegate{
   string error=null,hash=null;try{
    var drive=new DriveInfo(Path.GetPathRoot(dir));if(drive.AvailableFreeSpace<700L*1024*1024)throw new IOException("Нужно не менее 700 МБ свободного места в папке программы");
    string prefix=RepoUrl+"/releases/download/"+tag+"/",archive=Path.Combine(dir,"release.zip"),checksum=Path.Combine(dir,"release.sha256");
    DownloadAsset(prefix+ArchiveName+".sha256",checksum,4096,null);
    string expected=ParseChecksum(File.ReadAllText(checksum,Encoding.UTF8),ArchiveName);
    DownloadAsset(prefix+ArchiveName,archive,512L*1024*1024,delegate(long done,long total){
     try{BeginInvoke((Action)delegate{if(downloadingUpdate)updateStatus.Text="Скачивание "+tag+": "+(done/1048576)+" МБ"+(total>0?" / "+(total/1048576)+" МБ":"");});}catch(InvalidOperationException){}
    });
    if(FileSha256(archive)!=expected)throw new IOException("SHA-256 архива не совпадает. Установка отменена.");
    hash=ExtractVerifiedUpdate(archive,Path.Combine(dir,"new.exe"),tag);File.Delete(archive);File.Delete(checksum);
   }catch(Exception ex){error=ex.Message;try{Directory.Delete(dir,true);}catch{}}
   try{BeginInvoke((Action)delegate{
    downloadingUpdate=false;RefreshStatus();RefreshUpdateButton();
    if(error!=null){updateStatus.Text="Обновление не скачано: "+error;MessageBox.Show(this,error,"Ошибка скачивания",MessageBoxButtons.OK,MessageBoxIcon.Warning);return;}
    preparedDir=dir;preparedTag=tag;preparedHash=hash;updateStatus.Text="Версия "+tag+" скачана и проверена";RefreshUpdateButton();try{ConfirmInstall();}catch(Exception ex){updateStatus.Text="Не удалось начать установку";MessageBox.Show(this,ex.Message,"Обновление",MessageBoxButtons.OK,MessageBoxIcon.Warning);}
   });}catch(InvalidOperationException){try{Directory.Delete(dir,true);}catch{}}
  });
 }
 void ConfirmInstall(){
  if(preparedDir==null||preparedTag!=availableTag||!CanInstall())return;
  if(MessageBox.Show(this,"Версия "+preparedTag+" скачана и прошла проверку SHA-256. Установить сейчас? Программа автоматически закроется и запустится снова. Данные игры останутся на месте. Будет сохранена резервная копия старого EXE.","2 из 2 · Установить обновление",MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes){updateStatus.Text="Обновление готово. Установите позже.";return;}
  if(!CanInstall())throw new IOException("Сначала остановите игру и редактор");
  string target=Assembly.GetExecutingAssembly().Location,helper=Path.Combine(preparedDir,"updater.exe");
  using(var input=typeof(QuizApp).Assembly.GetManifestResourceStream("updater.exe"))using(var output=new FileStream(helper,FileMode.Create,FileAccess.Write,FileShare.None)){if(input==null)throw new IOException("Отсутствует модуль обновления");input.CopyTo(output);}
  using(var current=Process.GetCurrentProcess()){
   var args=new[]{current.Id.ToString(),current.StartTime.ToUniversalTime().Ticks.ToString(),target,preparedHash,port.ToString()};
   string command=String.Join(" ",Array.ConvertAll(args,QuoteArg));
   using(var process=Process.Start(new ProcessStartInfo(helper,command){UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=preparedDir})){if(process==null)throw new IOException("Не удалось запустить обновление");}
  }
  updateHandoff=true;Close();
 }
 static string QuoteArg(string value){return "\""+value.Replace("\"","\\\"")+"\"";}
 static void TestVerifiedArchive(){
  string dir=Path.Combine(Path.GetTempPath(),"quiz-archive-test-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(dir);
  try{
   string exe=Path.Combine(dir,"fixture.exe"),archive=Path.Combine(dir,"fixture.zip"),destination=Path.Combine(dir,"new.exe");File.WriteAllBytes(exe,new byte[]{77,90,1,2,3,4});string hash=FileSha256(exe);
   using(var zip=ZipFile.Open(archive,ZipArchiveMode.Create)){
    zip.CreateEntryFromFile(exe,"Local Party Quiz.exe");
    using(var writer=new StreamWriter(zip.CreateEntry("build-info.json").Open(),Encoding.UTF8))writer.Write(new JavaScriptSerializer().Serialize(new{releaseVersion="build-10-1",exeSha256=hash,exeBytes=6}));
    using(var writer=new StreamWriter(zip.CreateEntry("SHA256SUMS.txt").Open(),Encoding.UTF8))writer.Write(hash+"  Local Party Quiz.exe");
    using(var writer=new StreamWriter(zip.CreateEntry("../never-extracted.txt").Open()))writer.Write("not extracted");
   }
   if(ExtractVerifiedUpdate(archive,destination,"build-10-1")!=hash||FileSha256(destination)!=hash)throw new IOException("Verified extraction failed");
   bool rejected=false;try{ExtractVerifiedUpdate(archive,Path.Combine(dir,"wrong.exe"),"build-10-2");}catch(IOException){rejected=true;}if(!rejected)throw new IOException("Wrong archive version accepted");
   rejected=false;try{ParseChecksum(new string('a',64)+"  other.zip",ArchiveName);}catch(IOException){rejected=true;}if(!rejected)throw new IOException("Wrong checksum filename accepted");
  }finally{Directory.Delete(dir,true);}
 }
 static void TestUpdateMetadata(){
  if(!NewerBuild("build-9-1","build-10-1")||!NewerBuild("build-9-1","build-9-2")||NewerBuild("build-10-1","build-9-2")||NewerBuild("build-9-1","build-9-1")||NewerBuild("build-9-1","build-9-1/../evil")||!NewerBuild("local","build-10-1"))throw new Exception("Release version ordering failed");
  if(ParseChecksum(new string('a',64)+"  "+ArchiveName,ArchiveName)!=new string('a',64)||!TrustedDownloadUri(new Uri("https://release-assets.githubusercontent.com/test"))||TrustedDownloadUri(new Uri("https://github.com.evil.example/test"))||TrustedDownloadUri(new Uri("http://github.com/test")))throw new Exception("Update download validation failed");
  string json="{\"tag_name\":\"build-10-1\",\"draft\":false,\"prerelease\":false,\"assets\":[{\"name\":\"local-party-quiz-windows-x64.zip\",\"state\":\"uploaded\",\"size\":147000000},{\"name\":\"local-party-quiz-windows-x64.zip.sha256\",\"state\":\"uploaded\",\"size\":100}]}";
  if(PublishedTag(json)!="build-10-1"||PublishedTag(json.Replace("\"draft\":false","\"draft\":true"))!=null||PublishedTag(json.Replace("\"prerelease\":false","\"prerelease\":true"))!=null||PublishedTag(json.Replace("\"state\":\"uploaded\"","\"state\":\"new\""))!=null)throw new Exception("Release metadata validation failed");
 }
 static readonly string DotNetUrl="https://dotnet.microsoft.com/en-us/download/dotnet-framework/net48",VcUrl="https://aka.ms/vc14/vc_redist.x64.exe";
 void Downloads(){var f=new Form{Text="Официальные компоненты Microsoft",Width=580,Height=230,StartPosition=FormStartPosition.CenterParent};var panel=new FlowLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(20),FlowDirection=FlowDirection.TopDown};f.Controls.Add(panel);panel.Controls.Add(new Label{Text="Node и Python устанавливать не нужно: движок встроен.",AutoSize=true});foreach(var pair in new[]{new[]{".NET Framework 4.8 Runtime",DotNetUrl},new[]{"Visual C++ Runtime x64",VcUrl}}){string address=pair[1];var link=new LinkLabel{Text=pair[0],AutoSize=true,Margin=new Padding(5,15,5,5)};link.LinkClicked+=delegate{Process.Start(new ProcessStartInfo(address){UseShellExecute=true});};panel.Controls.Add(link);}f.ShowDialog(this);}
 string CheckPc(){
  var report=new StringBuilder();if(!Environment.Is64BitOperatingSystem)throw new Exception("Нужна 64-разрядная Windows.");report.AppendLine("OK: Windows x64, .NET "+Environment.Version);
  Directory.CreateDirectory(BaseDir);var probe=Path.Combine(BaseDir,"write-test-"+Guid.NewGuid().ToString("N"));try{File.WriteAllText(probe,"test");File.Delete(probe);}catch(Exception e){throw new Exception("Нет доступа к папке данных "+BaseDir+": "+e.Message);}report.AppendLine("OK: запись в папку данных");
  var drive=new DriveInfo(Path.GetPathRoot(BaseDir));if(!File.Exists(Path.Combine(Runtime,".complete"))&&drive.AvailableFreeSpace<500L*1024*1024)throw new Exception("Для распаковки нужно не менее 500 МБ свободного места.");report.AppendLine("OK: место для файлов");Extract();
  var psi=new ProcessStartInfo(Path.Combine(Runtime,"node.exe"),"--version"){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true};
  try{using(var process=Process.Start(psi)){if(!process.WaitForExit(8000)){process.Kill();throw new Exception("Движок не отвечает");}if(process.ExitCode!=0)throw new Exception(process.StandardError.ReadToEnd());report.AppendLine("OK: встроенный Node "+process.StandardOutput.ReadToEnd().Trim());}}catch(Exception e){throw new Exception("Не запускается встроенный движок: "+e.Message+"\nПри ошибке DLL: "+VcUrl);}
  int listener=Listener();report.AppendLine(listener==0?"OK: порт "+port+" свободен":TrustedScript(listener)!=null?"OK: на порту найден наш сервер":"ВНИМАНИЕ: порт занят другой программой");
  report.AppendLine("Доступ с другого устройства проверяется на телефоне: изоляция Wi-Fi и брандмауэр могут ограничивать подключения.");File.WriteAllText(Path.Combine(BaseDir,"diagnostics.txt"),report.ToString());return report.ToString();
 }
 void StartServer(bool editMode=false){
 CheckPc();
 if(child!=null&&!child.HasExited){if(editorMode==editMode){RefreshStatus();return;}if(editMode)throw new Exception("Сначала остановите игру.");if(MessageBox.Show("Запустить последнюю подготовленную игру? Убедитесь, что черновик сохранён и игра подготовлена в редакторе.","Запуск игры",MessageBoxButtons.YesNo)!=DialogResult.Yes)return;StopServer();}
 int existing=Listener();
 if(existing!=0){
  if(editMode)throw new Exception("Сначала остановите работающий сервер.");
  string script=TrustedScript(existing);if(script==null)throw new Exception("Порт "+port+" занят другой программой. Она не будет остановлена.");
  child=Process.GetProcessById(existing);
  if(File.Exists(OwnerFile)){try{var record=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(File.ReadAllText(OwnerFile));if(Convert.ToInt32(record["pid"])==existing&&Convert.ToString(record["started"])==child.StartTime.ToUniversalTime().Ticks.ToString()){token=Convert.ToString(record["token"]);var info=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(Call("/api/info"));if(!info.ContainsKey("editorMode")||Convert.ToBoolean(info["editorMode"])||!String.Equals(script,Path.Combine(Runtime,"server.mjs"),StringComparison.OrdinalIgnoreCase))throw new Exception("Нужен новый экземпляр движка");editorMode=false;RefreshStatus();timer.Start();Log("Attached verified server "+existing);return;}}catch{}}
  Log("Migrating verified legacy server "+existing+" "+script);
  StopServer();
  string previous=Path.Combine(Path.GetDirectoryName(script),"data","local-party-quiz");var destination=Path.GetDirectoryName(OwnerFile);Directory.CreateDirectory(destination);
  foreach(string file in new[]{"state.json","config.json"}){var origin=Path.Combine(previous,file);var target=Path.Combine(destination,file);if(File.Exists(origin)&&!File.Exists(target))File.Copy(origin,target);}
 }
 var data=Path.GetDirectoryName(OwnerFile);Directory.CreateDirectory(data);
 var psi=new ProcessStartInfo(Path.Combine(Runtime,"node.exe"),"\""+Path.Combine(Runtime,"server.mjs")+"\""){WorkingDirectory=Runtime,UseShellExecute=false,CreateNoWindow=true};
 psi.EnvironmentVariables["PORT"]=port.ToString();psi.EnvironmentVariables["QUIZ_FILE"]=Path.Combine(Runtime,"quizzes","blank","quiz.json");psi.EnvironmentVariables["QUIZ_DATA_DIR"]=data;psi.EnvironmentVariables["QUIZ_LAUNCHER_TOKEN"]=token;psi.EnvironmentVariables["QUIZ_EDITOR_ONLY"]=editMode?"1":"0";editorMode=editMode;
 child=Process.Start(psi);File.WriteAllText(OwnerFile,new JavaScriptSerializer().Serialize(new {pid=child.Id,started=child.StartTime.ToUniversalTime().Ticks.ToString(),token=token,editorMode=editMode}));
 for(int i=0;i<100;i++){if(child.HasExited)throw new Exception("Сервер завершился при запуске. Подробности: "+Path.Combine(BaseDir,"launcher.log"));try{Call("/api/info");RefreshStatus();timer.Start();Log("Started server "+child.Id);return;}catch{Thread.Sleep(100);}}
 throw new Exception("Сервер не ответил после запуска.");
 }
 void StopServer(){
 timer.Stop();
 try{
  if(child==null){int pid=Listener();if(pid!=0){if(TrustedScript(pid)==null)throw new Exception("На порту работает другая программа. Остановка отменена.");child=Process.GetProcessById(pid);}}
  if(child!=null){if(!child.HasExited){child.Kill();if(!child.WaitForExit(5000))throw new Exception("Процесс сервера не завершился.");}child.Dispose();child=null;}
  if(Listener()!=0)throw new Exception("Порт всё ещё занят. Сервер не считается остановленным.");
  status.Text="Сервер остановлен. Игра недоступна, данные сохранены.";ClearStats();editorMode=false;addresses.Text="Откройте редактор или запустите игру.";UpdateButtons(false,false);Log("Stopped; port confirmed closed");
 }catch(Exception e){status.Text="Не удалось остановить: "+e.Message;Log(e.ToString());throw;}
 finally{if(Visible)timer.Start();}
 }
 static bool Flag(Dictionary<string,object> d,string key){return d!=null&&d.ContainsKey(key)&&Convert.ToBoolean(d[key]);}
 void ClearStats(){gameStatus.Text="Нет актуальных данных о сессии";progressLabel.Text="Прогресс недоступен";progress.Value=0;scores.Items.Clear();}
 void UpdateButtons(bool game,bool editing){updateIdle=!game&&!editing;RefreshUpdateButton();controlsByName["Сбросить сессию"].Enabled=!downloadingUpdate;foreach(var name in new[]{"Открыть телевизор","Пульт ведущего","Игроки","Заменить ведущего"})controlsByName[name].Enabled=game;controlsByName["Редактор игры"].Enabled=!game&&!downloadingUpdate;
  controlsByName["Запустить игру"].Enabled=!game&&!downloadingUpdate;controlsByName["Запустить игру"].Text="Запустить сервер";
  modeSelect.Enabled=false;controlsByName["Начать автоигру"].Enabled=false;
  if(!game)modeHelp.Text="После запуска сервера выберите режим игры.";
 controlsByName["Остановить игру"].Enabled=game||editing;controlsByName["Остановить игру"].Text=editing?"Закрыть редактор":"Остановить игру";}
 void RefreshStatus(){
  var serializer=new JavaScriptSerializer();serializer.MaxJsonLength=12*1024*1024;bool gameReady=false;
  try{var obj=serializer.Deserialize<Dictionary<string,object>>(Call("/api/info"));bool editing=obj.ContainsKey("editorMode")&&Convert.ToBoolean(obj["editorMode"]);UpdateButtons(!editing,editing);if(editing){status.Text="Режим редактирования · игровой сервер выключен";addresses.Text="Редактор доступен только на этом компьютере.";ClearStats();return;}bool auto=Convert.ToString(obj["mode"])=="automatic";gameReady=Flag(obj,"gameReady");
   addresses.Text="Игроки: "+obj["joinUrl"]+"\nТелевизор: "+obj["tvUrl"]+(auto?"":"\nВедущий: "+obj["hostUrl"]);
   controlsByName["Пульт ведущего"].Enabled=!auto;controlsByName["Заменить ведущего"].Enabled=!auto;
   status.Text=gameReady?"Сервер работает · порт "+port:"Игра не подготовлена · остановите сервер и откройте редактор";}
  catch{bool busy=Listener()!=0;status.Text=!busy?"Сервер остановлен. Игра недоступна.":"Порт занят или сервер не отвечает. Проверьте журнал.";ClearStats();UpdateButtons(false,false);updateIdle=!busy;RefreshUpdateButton();controlsByName["Остановить игру"].Enabled=busy;addresses.Text="Откройте редактор или запустите игру.";return;}
  try{
   var d=serializer.Deserialize<Dictionary<string,object>>(Call("/api/launcher/status"));
   var people=(System.Collections.IList)d["players"];int online=0;foreach(Dictionary<string,object> p in people)if(Convert.ToBoolean(p["online"]))online++;
   var phase=Convert.ToString(d["phase"]);bool auto=Convert.ToString(d["mode"])=="automatic";
   updatingMode=true;try{modeSelect.SelectedIndex=auto?1:0;}finally{updatingMode=false;}
   modeSelect.Enabled=Flag(d,"canChangeMode");
   controlsByName["Начать автоигру"].Enabled=gameReady&&auto&&phase=="lobby"&&online>0;
   modeHelp.Text=auto?(phase=="lobby"?"Откройте телевизор, дождитесь игроков и нажмите «Начать автоигру».":"Автоигра: каждый отвечает или пропускает вопрос на телефоне."):
    "Игра с ведущим: откройте телевизор и отсканируйте QR для пульта.";
   var names=new Dictionary<string,string>{{"rounds","Выбор раунда"},{"board","Выбор вопроса"},{"question","Приём ответов"},{"locked","Ответы закрыты"},{"reveal","Ответ раскрыт"},{"lobby","Ожидание запуска"},{"intermission","Результаты раунда"},{"finished","Игра завершена"}};
   var tv=d["tvStatus"] as Dictionary<string,object>;var display=d["display"] as Dictionary<string,object>;bool tvOnline=Convert.ToBoolean(d["tvConnected"]);string tvDetail=!tvOnline?"ТВ: ожидание подключения":"Звук: "+(!Flag(display,"soundEnabled")?"выключен":Flag(tv,"autoplayBlocked")?"нужно нажатие на ТВ":Flag(tv,"soundReady")?"готов":"проверяется")+"    Полный экран: "+(Flag(tv,"fullscreen")?"включён":!Flag(display,"fullscreenRequested")?"выключен":Flag(tv,"fullscreenBlocked")?"нужно нажатие / настройка ТВ":"ожидание");
   var q=d["question"] as Dictionary<string,object>;string detail=q==null?"":Convert.ToString(q["topic"])+" · "+q["price"]+" очков · ответили "+q["answered"]+"/"+(auto?q["expected"]:people.Count)+(phase=="question"&&!auto?" · "+q["seconds"]+" сек.":"");
   gameStatus.Text=Convert.ToString(d["title"])+" · "+(Convert.ToBoolean(d["paused"])?"Пауза":names.ContainsKey(phase)?names[phase]:phase)+"\n"+(auto?"Без ведущего":"Ведущий: "+(Convert.ToBoolean(d["hostConnected"])?"на связи":"не подключён"))+"    ТВ: "+(Convert.ToBoolean(d["tvConnected"])?"на связи":"не подключён")+"\n"+tvDetail+"\nУчастники: "+online+" на связи / "+people.Count+" зарегистрировано"+(d["round"]==null?"":" · "+d["round"])+"\n"+detail+(q==null?"":"\n"+Convert.ToString(q["prompt"]));
   int done=Convert.ToInt32(d["completedQuestions"]),total=Convert.ToInt32(d["totalQuestions"]);progress.Maximum=Math.Max(1,total);progress.Value=Math.Min(done,progress.Maximum);progressLabel.Text="Разыграно "+done+" / "+total+" вопросов · Раундов завершено "+d["finishedRounds"]+" / "+d["totalRounds"];
   scores.BeginUpdate();try{scores.Items.Clear();foreach(Dictionary<string,object> p in people){var item=new ListViewItem(Convert.ToString(p["name"]));item.SubItems.Add(Convert.ToString(p["score"]));item.SubItems.Add(Convert.ToBoolean(p["online"])?"На связи":"Нет связи");scores.Items.Add(item);}}finally{scores.EndUpdate();}
  }catch{ClearStats();}
 }
 void Open(string route){string address=baseUrl+route;if(route=="/editor"){if(child==null||child.HasExited)StartServer(true);if(!editorMode)throw new Exception("Сначала остановите игру.");Process.Start(new ProcessStartInfo(address){UseShellExecute=true});return;}try{var obj=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(Call("/api/info"));address=(string)obj[route=="/tv"?"tvUrl":route=="/host"?"hostUrl":"joinUrl"];}catch{}Process.Start(new ProcessStartInfo(address){UseShellExecute=true});}
 void SelectMode(string mode){Call("/api/launcher/mode",new JavaScriptSerializer().Serialize(new{mode=mode}));RefreshStatus();}
 void AutoStart(){Call("/api/launcher/auto/start","{}");RefreshStatus();}
 void TestAutoControl(){
  SelectMode("automatic");
  var snap=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(Call("/api/launcher/status"));
  if(Convert.ToString(snap["mode"])!="automatic"||Convert.ToString(snap["phase"])!="lobby"||modeSelect.SelectedIndex!=1||controlsByName["Начать автоигру"].Enabled||controlsByName["Пульт ведущего"].Enabled)throw new IOException("Automatic lobby controls failed");
  bool refused=false;try{AutoStart();}catch(WebException e){using(var response=e.Response as HttpWebResponse){refused=response!=null&&(int)response.StatusCode==409;}}
  if(!refused)throw new IOException("Started an unprepared automatic session");
  SelectMode("hosted");
  if(modeSelect.SelectedIndex!=0||!controlsByName["Пульт ведущего"].Enabled)throw new IOException("Hosted controls were not restored");
 }
 void Admin(string action){bool temporary=false;if(child==null||child.HasExited){if(action!="reset")throw new Exception("Сначала запустите игру.");StartServer(true);temporary=true;}try{Call("/api/launcher/"+action,"{}");RefreshStatus();}finally{if(temporary)StopServer();}}
 [STAThread]static int Main(string[] args){int p=8787;bool smoke=false;foreach(string a in args){if(a.StartsWith("--port="))int.TryParse(a.Substring(7),out p);if(a=="--smoke")smoke=true;}Application.EnableVisualStyles();var app=new QuizApp(p);if(!smoke){bool created;using(var mutex=new System.Threading.Mutex(true,"LocalPartyQuiz-"+p,out created)){if(!created){MessageBox.Show("Приложение квиза уже открыто. Используйте первое окно.","Квиз");return 0;}Application.Run(app);}return 0;}string result="";try{TestUpdateMetadata();TestVerifiedArchive();Extract();app.StartServer();bool ready=false;for(int i=0;i<100;i++){Thread.Sleep(100);try{app.Call("/api/info");ready=true;break;}catch{}}if(!ready)throw new Exception("Readiness timeout");app.Admin("reset");app.TestAutoControl();app.Admin("replace");string svg=app.Call("/api/qr.svg?text=http%3A%2F%2Flocalhost%2Fhost");if(!svg.Contains("<svg"))throw new Exception("QR failed");app.StopServer();if(app.Listener()!=0)throw new Exception("Stop left listener active");app.StartServer(true);if(!app.Call("/api/editor/draft").Contains("\"draft\""))throw new Exception("Editor draft unavailable");bool denied=false;try{app.Call("/api/state");}catch(WebException e){var response=e.Response as HttpWebResponse;denied=response!=null&&(int)response.StatusCode==409;}if(!denied)throw new Exception("Game API available in editor mode");app.StopServer();app.StartServer();denied=false;try{app.Call("/api/editor/draft");}catch(WebException e){var response=e.Response as HttpWebResponse;denied=response!=null&&(int)response.StatusCode==409;}if(!denied)throw new Exception("Editor API available in game mode");app.StopServer();if(app.Listener()!=0)throw new Exception("Restart/stop left listener active");result="PASS: update metadata, verified archive, embedded server, automatic lobby controls, reset/replace/QR, isolated editor and game modes, verified stop, restart and closed port.";return 0;}catch(Exception e){result="FAIL: "+e;return 1;}finally{try{app.StopServer();}catch(Exception e){result+=" Stop: "+e.Message;}File.WriteAllText(Path.Combine(Path.GetTempPath(),"LocalPartyQuiz-smoke.txt"),result);}}
}
