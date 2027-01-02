#pragma once

#include "Interfaces/ITerminalView.h"
#include "Interfaces/IInput.h"
#include "Interfaces/IUtilityService.h"
#include "Models/TerminalCommand.h"
#include "Interfaces/ICanService.h"
#include "Interfaces/ILittleFsService.h"
#include "Transformers/ArgTransformer.h"
#include "Managers/UserInputManager.h"
#include "States/GlobalState.h"
#include "Shells/HelpShell.h"

class CanController {
public:
    CanController(ITerminalView& terminalView, IInput& terminalInput, UserInputManager& userInputManager,
                  IUtilityService& utilityService, ICanService& canService, ILittleFsService& littleFsService,
                  ArgTransformer& argTransformer, HelpShell& helpShell);

    // Entry point to handle CAN commands
    void handleCommand(const TerminalCommand& cmd);

    // Ensure the CAN controller is configured
    void ensureConfigured();

private:
    ITerminalView& terminalView;
    IInput& terminalInput;
    UserInputManager& userInputManager;
    IUtilityService& utilityService;
    ICanService& canService;
    ILittleFsService& littleFsService;
    ArgTransformer& argTransformer;
    HelpShell& helpShell;
    GlobalState& state = GlobalState::getInstance();
    bool configured = false;

    // Sniffing all CAN frames
    void handleSniff();

    // Recording CAN frames to a SavvyCAN-compatible GVRET CSV file
    void handleRecord(const TerminalCommand& cmd);

    // Status of the CAN controller
    void handleStatus();

    // Sending a CAN frame with specific ID
    void handleSend(const TerminalCommand& cmd);

    // Receiving a CAN frame with specific ID
    void handleReceive(const TerminalCommand& cmd);

    // Configuring the CAN controller
    bool handleConfig();

    // Help message for CAN commands
    void handleHelp();

    // Build and validate a root LittleFS .csv path for recording
    bool resolveRecordPath(const std::string& requestedName, std::string& outPath);
};
