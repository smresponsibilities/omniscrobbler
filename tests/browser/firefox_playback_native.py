"""Privileged WebDriver probes for a disposable Firefox extension fixture only."""
from contextlib import contextmanager


@contextmanager
def chrome(driver):
    driver.set_context("chrome")
    try:
        yield
    finally:
        driver.set_context("content")


class FirefoxPlaybackNative:
    def __init__(self, driver, addon):
        self.driver = driver
        self.addon = addon

    def begin_trace(self):
        with chrome(self.driver):
            return self.driver.execute_script(r"""
                const addon=arguments[0];
                const {ExtensionActivityLog}=ChromeUtils.importESModule(
                  'resource://gre/modules/ExtensionActivityLog.sys.mjs');
                const host=Services.wm.getMostRecentWindow('navigator:browser');
                if (host.__omniPlaybackTrace) throw new Error('Duplicate playback trace');
                const {ExtensionParent}=ChromeUtils.importESModule(
                  'resource://gre/modules/ExtensionParent.sys.mjs');
                const extension=ExtensionParent.GlobalManager.getExtension(addon);
                const registeredBase=extension.baseURI.spec;
                const fixtureTab=ExtensionParent.apiManager.global.tabTracker.getBrowserData(
                  host.gBrowser.selectedBrowser).tabId;
                if (!Number.isInteger(fixtureTab)) throw new Error('Missing fixture tab identity');
                const counts={contentHeartbeat:0,backgroundHeartbeat:0,ownSender:0,
                  topFrame:0,mediaSourceMatches:0,stableDocument:0,nativeDocument:0,
                  legacyWitnessSent:0,legacyWitnessReceived:0,fixtureContentListener:0,
                  fixtureStorageRead:0,scopedTabQuery:0,fixtureTabRead:0,fixtureScriptInjection:0};
                const contentErrors=[];
                const consoleListener={
                  observe(message){
                    let error;
                    try { error=message.QueryInterface(Ci.nsIScriptError); } catch { return; }
                    // Never retain diagnostic message text, origins, stacks, or local filesystem paths.
                    if (error.sourceName!==registeredBase+'content-scripts/scrobbler.js' ||
                        contentErrors.length>=8 || (error.flags & Ci.nsIScriptError.warningFlag)) return;
                    const kind=/^(SyntaxError|ReferenceError|TypeError|RangeError|SecurityError)\b/
                      .exec(error.errorMessage??'')?.[1]??'script-error';
                    contentErrors.push({kind,line:Math.min(error.lineNumber,1000000),
                      column:Math.min(error.columnNumber,1000000)});
                  },
                };
                const increment=key=>counts[key]=Math.min(counts[key]+1,999);
                const callback=event=>{
                  const args=event.data?.args;
                  if (event.type==='api_call' && Array.isArray(args)) {
                    const [arg]=args;
                    if (event.name==='tabs.query' && Array.isArray(arg?.url) &&
                        arg.url.length===1 && arg.url[0]==='http://127.0.0.1/*') increment('scopedTabQuery');
                    if (event.name==='tabs.get' && arg===fixtureTab) increment('fixtureTabRead');
                    if (event.name==='scripting.executeScript' && arg?.target?.tabId===fixtureTab &&
                        arg.target.allFrames!==true && !arg.target.frameIds?.some(id=>id!==0) &&
                        arg.files?.length===1 && /^\/?content-scripts\/scrobbler\.js$/.test(arg.files[0])) {
                      increment('fixtureScriptInjection');
                    }
                  }
                  if (event.type==='api_call' && event.data?.tabId===fixtureTab) {
                    if (event.name==='runtime.onMessage.addListener') increment('fixtureContentListener');
                    if (event.name==='storage.local.get') increment('fixtureStorageRead');
                  }
                  if (event.type==='api_call' && event.name==='runtime.sendMessage' &&
                      args?.some(arg=>arg?.type==='heartbeat')) increment('contentHeartbeat');
                  if (event.type==='api_call' && event.name==='tabs.sendMessage' &&
                      args?.some(arg=>arg?.type==='capture-document-witness') &&
                      args?.some(arg=>arg?.frameId===0)) increment('legacyWitnessSent');
                  if (event.type!=='api_event' || event.name!=='runtime.onMessage') return;
                  const [message,sender]=args??[];
                  if (message?.type==='capture-document-witness') increment('legacyWitnessReceived');
                  if (message?.type!=='heartbeat') return;
                  increment('backgroundHeartbeat');
                  if (sender?.id===addon) increment('ownSender');
                  if (sender?.frameId===0) increment('topFrame');
                  if (typeof message.state?.url==='string' && sender?.tab?.url===message.state.url)
                    increment('mediaSourceMatches');
                  if (/^[a-f0-9]{32}$/.test(message.captureDocumentNonce??''))
                    increment('stableDocument');
                  if (typeof sender?.documentId==='string' && sender.documentId)
                    increment('nativeDocument');
                };
                ExtensionActivityLog.addListener(addon,callback);
                Services.console.registerListener(consoleListener);
                host.__omniPlaybackTrace={counts,callback,contentErrors,consoleListener};
                return true;
            """, self.addon)

    def finish_trace(self):
        with chrome(self.driver):
            return self.driver.execute_script("""
                const addon=arguments[0];
                const {ExtensionActivityLog}=ChromeUtils.importESModule(
                  'resource://gre/modules/ExtensionActivityLog.sys.mjs');
                const host=Services.wm.getMostRecentWindow('navigator:browser');
                const trace=host.__omniPlaybackTrace;
                if (!trace) return null;
                ExtensionActivityLog.removeListener(addon,trace.callback);
                Services.console.unregisterListener(trace.consoleListener);
                delete host.__omniPlaybackTrace;
                return {counts:trace.counts,contentErrors:trace.contentErrors};
            """, self.addon)

    def parse_installed_content_script(self):
        with chrome(self.driver):
            return self.driver.execute_async_script("""
                const addon=arguments[0],done=arguments[arguments.length-1];
                const {ExtensionParent}=ChromeUtils.importESModule(
                  'resource://gre/modules/ExtensionParent.sys.mjs');
                const extension=ExtensionParent.GlobalManager.getExtension(addon);
                if (!extension?.temporarilyInstalled) {done('not-disposable');return;}
                const source=new URL('content-scripts/scrobbler.js',extension.baseURI.spec);
                // Compile the already-installed file with this Gecko parser, never execute it.
                ChromeUtils.compileScript(source.href).then(
                  ()=>done('parsed'),
                  error=>done(error?.name==='SyntaxError'?'syntax-error':'compile-unavailable'));
            """, self.addon)

    def background(self):
        with chrome(self.driver):
            return self.driver.execute_script("""
                const { ExtensionParent }=ChromeUtils.importESModule(
                  'resource://gre/modules/ExtensionParent.sys.mjs');
                const extension=ExtensionParent.GlobalManager.getExtension(arguments[0]);
                return {context:extension?.backgroundContext?.childId??null,
                  temporary:extension?.temporarilyInstalled??false,
                  state:extension?.backgroundState??null};
            """, self.addon)

    def unload_background(self):
        with chrome(self.driver):
            return self.driver.execute_async_script("""
                const addon=arguments[0], done=arguments[arguments.length-1];
                const { ExtensionParent }=ChromeUtils.importESModule(
                  'resource://gre/modules/ExtensionParent.sys.mjs');
                const extension=ExtensionParent.GlobalManager.getExtension(addon);
                if (!extension?.temporarilyInstalled || extension.persistentBackground ||
                    !extension.backgroundContext?.childId ||
                    typeof extension.terminateBackground!=='function') {
                  done(false);
                  return;
                }
                // Use the browser's own nonpersistent background termination operation.
                extension.terminateBackground({disableResetIdleForTest:true}).then(
                  ()=>done(!extension.backgroundContext), ()=>done(false));
            """, self.addon)
