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
            return self.driver.execute_script("""
                const addon=arguments[0];
                const {ExtensionActivityLog}=ChromeUtils.importESModule(
                  'resource://gre/modules/ExtensionActivityLog.sys.mjs');
                const host=Services.wm.getMostRecentWindow('navigator:browser');
                if (host.__omniPlaybackTrace) throw new Error('Duplicate playback trace');
                const counts={contentHeartbeat:0,backgroundHeartbeat:0,ownSender:0,
                  topFrame:0,mediaSourceMatches:0,stableDocument:0,nativeDocument:0,
                  legacyWitnessSent:0,legacyWitnessReceived:0};
                const increment=key=>counts[key]=Math.min(counts[key]+1,999);
                const callback=event=>{
                  const args=event.data?.args;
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
                host.__omniPlaybackTrace={counts,callback};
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
                delete host.__omniPlaybackTrace;
                return trace.counts;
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
