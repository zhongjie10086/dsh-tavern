// One catalog feeds the server import validator and the frame's import map.
// The optional extension-only bindings require packaged assets and a manifest.
function tavernStModuleCatalog(extension = false) {
 const catalog = {
  'script.js':['characters','chat_metadata','this_chid','name1','name2','saveSettingsDebounced','substituteParams','chat','saveChatDebounced','saveChatConditional','sendTextareaMessage','eventSource','event_types','getRequestHeaders','getCurrentChatId','getCharacterCardFields','setExtensionPrompt','extension_prompt_types','extension_prompt_roles'],
  'scripts/world-info.js':['world_names','selected_world_info','METADATA_KEY','loadWorldInfo','saveWorldInfo'],
  'scripts/utils.js':['uuidv4','isTrueBoolean'],
  'scripts/power-user.js':['power_user'],
  'scripts/extensions.js':['saveMetadataDebounced','extension_settings','getContext','writeExtensionField'],
  'scripts/slash-commands/SlashCommand.js':['SlashCommand'],
  'scripts/slash-commands/SlashCommandArgument.js':['ARGUMENT_TYPE','SlashCommandNamedArgument','SlashCommandArgument'],
  'scripts/slash-commands/SlashCommandParser.js':['SlashCommandParser'],
  'scripts/slash-commands.js':['executeSlashCommands','executeSlashCommandsWithOptions'],
  'scripts/events.js':['eventSource','event_types'],
  'scripts/macros.js':['registerMacro','unregisterMacro'],
  'scripts/util/AccountStorage.js':['accountStorage'],
  'scripts/i18n.js':['t'],
  'scripts/preset-manager.js':['getPresetManager']
 };
 if(extension){
  catalog['lib.js']=['DOMPurify','Handlebars'];
  catalog['script.js'].push('saveCharacterDebounced');
  catalog['scripts/world-info.js'].push('worldInfoCache','getWorldInfoPrompt');
  catalog['scripts/extensions.js'].push('renderExtensionTemplateAsync');
  catalog['scripts/extensions/regex/engine.js']=['regex_placement','getRegexedString'];
  catalog['scripts/openai.js']=['promptManager'];
 }
 return catalog;
}
function tavernStFeatures(text) {
 // A long import list and computed module specifiers must not lose the ST map.
 const modules=/\b(?:import|export)\b/.test(text)&&(/\bscript\.js\b|\bscripts\/[^"'\x60\s]*\.js\b/.test(text)||/\bimport\s*\(\s*(?!["'])/.test(text));
 const composer=/\b(?:send_textarea|send_but|mes_stop|rightSendForm|send_form|sendTextareaMessage)\b/.test(text);
 const dom=composer||/(?:#chat\b|['"]chat['"]|\.mes_text\b|\.last_mes\b)/.test(text);
 const whitebox=/\b(?:__dshInstallXbTasks|XBTasks|STscript|xiaobaixStreamingGeneration|xb(?:get|set|add|del|push)var(?:_yaml(?:_idx)?)?|xbgen(?:raw)?)\b/i.test(text);
 return {modules,composer,dom,whitebox};
}
if(typeof module!=='undefined' && typeof module.filename==='string')module.exports={tavernStModuleCatalog,tavernStFeatures};
