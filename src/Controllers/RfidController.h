#pragma once

#include <string>
#include <vector>
#include <cstdint>
#include "Interfaces/IInput.h"
#include "Interfaces/ITerminalView.h"
#include "Interfaces/IUtilityService.h"
#include "Interfaces/IRfidService.h"
#include "Models/TerminalCommand.h"
#include "Managers/UserInputManager.h"
#include "Transformers/ArgTransformer.h"
#include "States/GlobalState.h"
#include "Shells/HelpShell.h"

class RfidController {
public:
    RfidController(
        ITerminalView& view,
        IInput& input,
        IUtilityService& utilityService,
        IRfidService& rfidService,
        UserInputManager& uim,
        ArgTransformer& transformer,
        HelpShell& helpShell
    );

    // Entry point for commands
    void handleCommand(const TerminalCommand& cmd);

    // Ensure the PN532 is configured
    void ensureConfigured();

private:
    // Command handlers
    void handleScan(const TerminalCommand& cmd);
    void handleRead(const TerminalCommand& cmd);
    void handleReadSector(const TerminalCommand& cmd);
    void handleBruteforce();
    void handleTagBruteforce();
    void handleSectorBruteforce();
    void handleWrite(const TerminalCommand& cmd);
    void handleWriteUid(); 
    void handleWriteBlock();
    void handleErase(const TerminalCommand& cmd);
    void handleClone(const TerminalCommand& cmd);
    void handleConfig();
    void handleHelp();
    
    void showClassicIssue(const RfidClassicSession& session, RfidResult result);
    void scanTag(const TerminalCommand& cmd, int mode, const MifareClassicKey& key);
    void showReadResult(const MifareClassicKey& key, bool showIdentity = true);
    bool showReadDump(bool wide = false);
    void showSectorReport();
    
private:
bool configured = false;

    ITerminalView& terminalView;
    IInput& terminalInput;
    IUtilityService& utilityService;
    IRfidService& rfidService;
    UserInputManager& userInputManager;
    ArgTransformer& argTransformer;
    HelpShell& helpShell;
    GlobalState& state = GlobalState::getInstance();
};
