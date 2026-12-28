#if defined(DEVICE_CARDPUTER) || defined(DEVICE_STICKS3) || defined(DEVICE_CHAIN_CAPTAIN)

#include "M5DeviceView.h"
#include "Boards/Common/BoardSpi.h"
#include "Data/WelcomeScreen.h"

// Center the 240 x 135 M5 layouts on taller panels.
static int contentTop() {
    return std::max<int>(0, (M5.Lcd.height() - WELCOME_IMAGE_HEIGHT) / 2);
}

void M5DeviceView::initialize() {
    M5.Lcd.fillScreen(BACKGROUND_COLOR);
}

SPIClass& M5DeviceView::getSharedSpiInstance() {
    return boardSpi;
}

void* M5DeviceView::getScreen() {
    return &M5.Lcd;
}

void M5DeviceView::welcome(TerminalTypeEnum& terminalType, std::string& terminalInfos) {
    if (terminalType == TerminalTypeEnum::SerialPort) {
        welcomeSerial(terminalInfos);
    } else if (terminalType == TerminalTypeEnum::WiFiAp) {
        welcomeHotspot(terminalInfos);
    } else {
        welcomeWeb(terminalInfos);
    }
}

void M5DeviceView::logo() {
    clear();

    GlobalState& state = GlobalState::getInstance();

    // img  
    M5.Lcd.setSwapBytes(true);
    M5.Lcd.pushImage(0, contentTop(), WELCOME_IMAGE_WIDTH, WELCOME_IMAGE_HEIGHT, WelcomeScreen);
    M5.Lcd.setSwapBytes(false);

    // Box
    int boxX = 10;
    int boxY = contentTop() + 97;
    int boxW = M5.Lcd.width() - 20;
    int boxH = 26;

    M5.Lcd.fillRoundRect(boxX, boxY, boxW, boxH, DEFAULT_ROUND_RECT, RECT_COLOR_DARK);
    M5.Lcd.drawRoundRect(boxX, boxY, boxW, boxH, DEFAULT_ROUND_RECT, PRIMARY_COLOR);

    // Text
    M5.Lcd.setTextSize(1.5);
    M5.Lcd.setTextColor(TEXT_COLOR);

    auto text = std::string("ESP32 Bit Pirate - ") + state.getVersion();
    int textX = (M5.Lcd.width() - M5.Lcd.textWidth(text.c_str())) / 2;
    int textY = boxY + 7;  // alignement vertical

    M5.Lcd.setCursor(textX, textY);
    M5.Lcd.print(text.c_str());
}

void M5DeviceView::show(PinoutConfig& config) {
    clear();

    const auto& mappings = config.getMappings();
    auto mode = config.getMode();


    M5.Lcd.setTextSize(2);

    if (mappings.size() > 4) {
        showDetailedConfig(config, 255);  // pas de selec active
        return;
    }

    showModeName(mode, contentTop() + 5);

    if (mappings.empty()) {
        noMapping();
        return;
    }

    int boxHeight = 24;
    int startY = contentTop() + 25;
    int spacing = 4;

    for (size_t i = 0; i < mappings.size(); ++i) {
        const std::string& mapping = mappings[i];
        int y = startY + i * (boxHeight + spacing);

        M5.Lcd.fillRoundRect(DEFAULT_MARGIN, y, M5.Lcd.width() - 2 * DEFAULT_MARGIN, boxHeight, DEFAULT_ROUND_RECT, RECT_COLOR_DARK);
        M5.Lcd.drawRoundRect(DEFAULT_MARGIN, y, M5.Lcd.width() - 2 * DEFAULT_MARGIN, boxHeight, DEFAULT_ROUND_RECT, PRIMARY_COLOR);

        int16_t textX = (M5.Lcd.width() - M5.Lcd.textWidth(mapping.c_str())) / 2;
        int16_t textY = y + (boxHeight - M5.Lcd.fontHeight()) / 2 + 1;
        M5.Lcd.setCursor(textX, textY);
        M5.Lcd.setTextColor(TEXT_COLOR);
        M5.Lcd.print(mapping.c_str());
    }
}

void M5DeviceView::topBar(const std::string& title, bool submenu, bool searchBar) {
   M5.Lcd.fillRect(0, 0, M5.Lcd.width(), contentTop() + TOP_BAR_SIZE, BACKGROUND_COLOR);

   M5.Lcd.setTextSize(2);
   M5.Lcd.setTextColor(TEXT_COLOR);

    std::string text = title;
    if (searchBar) {
        text = title.empty() ? "Type to search" : title;
    }

   int x = (M5.Lcd.width() -M5.Lcd.textWidth(text.c_str())) / 2;
   M5.Lcd.setCursor(x, contentTop() + 16);
   M5.Lcd.printf(text.c_str());
}

void M5DeviceView::horizontalSelection(
    const std::vector<std::string>& options,
    uint16_t selectedIndex,
    const std::string& description1,
    const std::string& description2) {

    const int top = contentTop();
    M5.Lcd.fillRect(0, top + TOP_BAR_SIZE, M5.Lcd.width(), M5.Lcd.height(), BACKGROUND_COLOR);

    // Description 1
    M5.Lcd.setTextSize(1.7);
    M5.Lcd.setTextColor(PRIMARY_COLOR);
    M5.Lcd.setCursor((M5.Lcd.width() -M5.Lcd.textWidth(description1.c_str())) / 2, top + 46);
    M5.Lcd.printf(description1.c_str());

    // Description 2
    M5.Lcd.setTextSize(1);
    M5.Lcd.setCursor((M5.Lcd.width() -M5.Lcd.textWidth(description2.c_str())) / 2, top + 113);
    M5.Lcd.printf(description2.c_str());

    // Option sélectionnée (nom)
    const std::string& option = options[selectedIndex];
    M5.Lcd.fillRoundRect(37, top + 72, M5.Lcd.width() - 74, 50, DEFAULT_ROUND_RECT, RECT_COLOR_DARK);
    M5.Lcd.drawRoundRect(37, top + 72, M5.Lcd.width() - 74, 50, DEFAULT_ROUND_RECT, RECT_COLOR_LIGHT);

    M5.Lcd.setTextSize(2);
    M5.Lcd.setTextColor(TEXT_COLOR);
    M5.Lcd.setCursor((M5.Lcd.width() -M5.Lcd.textWidth(option.c_str())) / 2, top + 90);
    M5.Lcd.printf(option.c_str());

    // Flèches gauche/droite
    M5.Lcd.setCursor(15, top + 91);
    M5.Lcd.printf("<");
    M5.Lcd.setCursor(M5.Lcd.width() - 27, top + 91);
    M5.Lcd.printf(">");
}

void M5DeviceView::welcomeSerial(const std::string& baudStr) {
    M5.Lcd.fillScreen(BACKGROUND_COLOR);
    const int top = contentTop();

    // Top
    M5.Lcd.setCursor(14, top + 28);
    M5.Lcd.setTextSize(1.8);
    M5.Lcd.setTextColor(TEXT_COLOR);
    M5.Lcd.println("Open Serial (USB COM)");

    // Baud
    M5.Lcd.setTextSize(2);
    M5.Lcd.fillRoundRect(8, top + 50, 220, 40, DEFAULT_ROUND_RECT, RECT_COLOR_DARK);
    M5.Lcd.drawRoundRect(8, top + 50, 220, 40, DEFAULT_ROUND_RECT, PRIMARY_COLOR);
    M5.Lcd.setTextColor(TEXT_COLOR);
    auto baud = "Baudrate: " + baudStr;
    int16_t x = (M5.Lcd.width() - M5.Lcd.textWidth(baud.c_str())) / 2;
    M5.Lcd.setCursor(x, top + 63);
    M5.Lcd.printf(baud.c_str());
    
    // Sub
    M5.Lcd.setTextSize(1.5);
    M5.Lcd.setCursor(10, top + 100);
    M5.Lcd.println("Press any key in terminal");
}

void M5DeviceView::welcomeWeb(const std::string& ipStr) {
    M5.Lcd.fillScreen(BACKGROUND_COLOR);

    const int top = contentTop();
    M5.Lcd.setCursor(16, top + 34);
    M5.Lcd.setTextSize(1.6);
    M5.Lcd.setTextColor(TEXT_COLOR);
    M5.Lcd.println("Open browser to connect");

    M5.Lcd.setTextSize(1.8);
    M5.Lcd.fillRoundRect(8, top + 60, 220, 40, DEFAULT_ROUND_RECT, RECT_COLOR_DARK);
    M5.Lcd.drawRoundRect(8, top + 60, 220, 40, DEFAULT_ROUND_RECT, PRIMARY_COLOR);

    M5.Lcd.setTextColor(TEXT_COLOR);
    auto  ip = "http://" + ipStr;
    int16_t x = (M5.Lcd.width() - M5.Lcd.textWidth(ip.c_str())) / 2;
    M5.Lcd.setCursor(x, top + 73);
    M5.Lcd.printf( ip.c_str());

}

void M5DeviceView::welcomeHotspot(const std::string& ipStr) {
    GlobalState& state = GlobalState::getInstance();
    PinoutConfig config;
    config.setMode("HOTSPOT");
    config.setMappings({
        state.getActiveApName(),
        std::string("PW ") + state.getApPassword(),
        std::string("IP ") + ipStr,
        "CONNECT TO AP"
    });
    show(config);
}

void M5DeviceView::adapterMode(const std::string& adapterName, const std::string& description, const std::vector<std::string>& details) {
    M5.Lcd.fillScreen(BACKGROUND_COLOR);
    M5.Lcd.setTextColor(TEXT_COLOR, BACKGROUND_COLOR);

    M5.Lcd.setTextSize(2);
    int16_t titleX = (M5.Lcd.width() - M5.Lcd.textWidth(adapterName.c_str())) / 2;
    M5.Lcd.setCursor(titleX, contentTop() + 16);
    M5.Lcd.println(adapterName.c_str());

    M5.Lcd.setTextSize(1);
    size_t detailCount = std::min<size_t>(details.size(), 8);
    size_t detailRows = (detailCount + 1) / 2;
    for (size_t i = 0; i < detailCount; ++i) {
        int col = i % 2;
        int row = i / 2;
        int boxX = 12 + (col * 112);
        int boxY = contentTop() + 44 + (row * 16);
        int boxW = 104;
        M5.Lcd.fillRoundRect(boxX, boxY, boxW, 13, DEFAULT_ROUND_RECT, RECT_COLOR_DARK);
        M5.Lcd.drawRoundRect(boxX, boxY, boxW, 13, DEFAULT_ROUND_RECT, PRIMARY_COLOR);
        int16_t detailX = boxX + ((boxW - M5.Lcd.textWidth(details[i].c_str())) / 2);
        M5.Lcd.setCursor(detailX, boxY + 3);
        M5.Lcd.print(details[i].c_str());
    }

    M5.Lcd.setTextSize(1);
    int16_t descX = (M5.Lcd.width() - M5.Lcd.textWidth(description.c_str())) / 2;
    int descY = contentTop() + (detailRows > 2 ? 112 : 86);
    M5.Lcd.setCursor(descX, descY);
    M5.Lcd.println(description.c_str());
    M5.Lcd.setTextColor(TEXT_COLOR_ALT, BACKGROUND_COLOR);
    const char* returnText = "Press any button to return";
    int16_t returnX = (M5.Lcd.width() - M5.Lcd.textWidth(returnText)) / 2;
    M5.Lcd.setCursor(returnX, descY + 14);
    M5.Lcd.println(returnText);
}

void M5DeviceView::clear() {
    M5.Lcd.fillScreen(BACKGROUND_COLOR);
}

void M5DeviceView::setRotation(uint8_t rotation) {
    M5.Lcd.setRotation(rotation);
}

void M5DeviceView::setBrightness(uint8_t brightness) {
    M5.Lcd.setBrightness(brightness);
}

uint8_t M5DeviceView::getBrightness() {
    return M5.Lcd.getBrightness();
}

void M5DeviceView::showModeName(std::string& mode, int y) {
    auto modeName = "Mode: " + mode;
    int16_t titleX = (M5.Lcd.width() - M5.Lcd.textWidth(modeName.c_str())) / 2;
    M5.Lcd.setTextColor(TEXT_COLOR, BLACK);
    M5.Lcd.setCursor(titleX, y);
    M5.Lcd.print("Mode: ");
    M5.Lcd.setTextColor(PRIMARY_COLOR, BLACK);
    M5.Lcd.print(mode.c_str());

}

void M5DeviceView::noMapping() {
    // Box frame
    M5.Lcd.drawRoundRect(10, contentTop() + 28, M5.Lcd.width() - 20, 97, DEFAULT_ROUND_RECT, PRIMARY_COLOR);

    // Description
    std::string map = "Nothing to display";
    M5.Lcd.setTextSize(1.5);
    M5.Lcd.setTextColor(TEXT_COLOR);
    int16_t titleX = (M5.Lcd.width() - M5.Lcd.textWidth(map.c_str())) / 2;
    M5.Lcd.setCursor(titleX, contentTop() + 70);
    M5.Lcd.printf(map.c_str());
}

void M5DeviceView::showDetailedConfig(const PinoutConfig& config, int selectedIndex) {
    clear();

    const auto& mappings = config.getMappings();
    auto mode = config.getMode();
    const size_t count = mappings.size();

    uint8_t halfWidth = (M5.Lcd.width() - 20) / 2;
    uint8_t sizeY = 22;
    uint8_t startY = contentTop() + 10;
    uint8_t stepY = 26;
    uint8_t margin = DEFAULT_MARGIN;
    uint8_t textOffsetY = 13;
    bool selected;

    M5.Lcd.setTextSize(2);
    showModeName(mode, M5.Lcd.height() - contentTop() - 15);

    M5.Lcd.setTextSize(1);

    for (size_t i = 0; i < count; ++i) {
        selected = (i == selectedIndex);

        uint8_t col = i / 4; // gauche (0) ou droite (1)
        uint8_t xPos = margin + col * (halfWidth + margin);
        uint8_t yPos = startY + (i % 4) * stepY;

        drawRect(selected, xPos, yPos, halfWidth, sizeY);
        M5.Lcd.setCursor(xPos + margin + 5, yPos + textOffsetY);
        M5.Lcd.setTextColor(TEXT_COLOR);
        M5.Lcd.print(mappings[i].c_str());
    }
}

void M5DeviceView::drawRect(bool selected, uint8_t margin, uint16_t startY, uint16_t sizeX, uint16_t sizeY) {
    // Draw rect
    if (selected) {
       M5.Lcd.fillRoundRect(margin, startY, sizeX, sizeY, DEFAULT_ROUND_RECT, PRIMARY_COLOR);
       M5.Lcd.setTextColor(TEXT_COLOR);
    } else {
       M5.Lcd.fillRoundRect(margin, startY, sizeX, sizeY, DEFAULT_ROUND_RECT, RECT_COLOR_DARK);
       M5.Lcd.drawRoundRect(margin, startY, sizeX, sizeY, DEFAULT_ROUND_RECT, PRIMARY_COLOR);
       M5.Lcd.setTextColor(TEXT_COLOR);
    }
}

void M5DeviceView::loading() {
    clear();
    M5.Lcd.setTextSize(1.5);
    M5.Lcd.fillRoundRect(20, 20, M5.Lcd.width() - 40, M5.Lcd.height() - 40, 5, RECT_COLOR_DARK);
    M5.Lcd.drawRoundRect(20, 20, M5.Lcd.width() - 40, M5.Lcd.height() - 40, 5, PRIMARY_COLOR);
    M5.Lcd.setTextColor(TEXT_COLOR);
    M5.Lcd.drawString("Loading...", 75, contentTop() + 60);
}

void M5DeviceView::drawLogicTrace(uint8_t pin, const std::vector<uint8_t>& buffer, uint8_t step) {
    static constexpr int canvasWidth = 240;
    static constexpr int canvasHeight = 65;
    static constexpr int midY = canvasHeight / 2;

    // Canvas
    M5Canvas canvas(&M5.Lcd);
    canvas.setColorDepth(8);
    canvas.createSprite(canvasWidth, canvasHeight);
    canvas.fillSprite(BACKGROUND_COLOR);

    // Trace
    int x0 = 0;
    for (size_t i = 1; i < buffer.size() && i < canvasWidth; ++i) {
        uint8_t prev = buffer[i - 1];
        uint8_t curr = buffer[i];
        int y1 = prev ? midY - 20 : midY + 20;
        int y2 = curr ? midY - 20 : midY + 20;

        if (curr != prev){
            canvas.drawLine(x0, y1, x0 + step, y1, PRIMARY_COLOR );
            canvas.drawLine(x0 + step, y1, x0 + step, y2, PRIMARY_COLOR );
        } else {
            canvas.drawLine(x0, y1, x0 + step, y2, PRIMARY_COLOR );
        }
        x0 += step;
        if (x0 > canvasWidth - step) break;
    }

    // GPIO num
    canvas.drawString("GPIO " + String(pin), 5, 0);

    // Center
    int x = (M5.Lcd.width() - canvasWidth) / 2;
    int y = contentTop() + 60;
    canvas.pushSprite(x, y);

    canvas.deleteSprite();
}

void M5DeviceView::drawAnalogicTrace(uint8_t pin, const std::vector<uint8_t>& buffer, uint8_t step) {
    static constexpr int canvasWidth = 240;
    static constexpr int canvasHeight = 65;

    M5Canvas canvas(&M5.Lcd);
    canvas.setColorDepth(8);
    canvas.createSprite(canvasWidth, canvasHeight);
    canvas.fillSprite(BACKGROUND_COLOR);

    // Trace
    int x = 0;
    for (size_t i = 1; i < buffer.size() && i < canvasWidth; i ++) {
        
        uint8_t prev = canvasHeight - 1 - (buffer[i - 1] >> 2);
        uint8_t curr = canvasHeight - 1 - (buffer[i] >> 2);
        canvas.drawLine(x, prev, x + step, curr, PRIMARY_COLOR);      
        x += step;
        if (x > canvasWidth - step) break;
    }

    // Pin num
    canvas.drawString("GPIO " + String(pin), 5, 0);

    canvas.pushSprite(0, contentTop() + 35);
    canvas.deleteSprite();
}

void M5DeviceView::drawWaterfall(
    const std::string& title,
    float startValue,
    float endValue,
    const char* unit,
    int rowIndex,
    int rowCount,
    int level
)
{
    const int W = M5.Lcd.width();
    const int H = M5.Lcd.height();

    const int headerH = 12;
    const int footerH = 12;
    const int graphY  = headerH;
    const int graphH  = H - headerH - footerH;

    const int midX = W / 2;
    const int barMaxPixels = midX - 2;

    // level to pixels
    if (level < 0) level = 0;
    if (level > 100) level = 100;
    int barPixels = (level * barMaxPixels) / 100;

    // First row, clear, title, labels 
    if (rowIndex == 0) {
        M5.Lcd.fillScreen(BACKGROUND_COLOR);

        M5.Lcd.setTextSize(1);
        M5.Lcd.setTextColor(TEXT_COLOR, BACKGROUND_COLOR);

        // Title
        M5.Lcd.setCursor(2, 2);
        M5.Lcd.printf("%s", title.c_str());

        // Format labels
        char bufStart[24];
        char bufEnd[24];

        if (unit && unit[0]) {
            snprintf(bufStart, sizeof(bufStart), "%.2f%s", startValue, unit);
            snprintf(bufEnd,   sizeof(bufEnd),   "%.2f%s", endValue,   unit);
        } else {
            snprintf(bufStart, sizeof(bufStart), "%.2f", startValue);
            snprintf(bufEnd,   sizeof(bufEnd),   "%.2f", endValue);
        }

        // Start (top right)
        M5.Lcd.setCursor(W - M5.Lcd.textWidth(bufStart) - 2, 2);
        M5.Lcd.printf("%s", bufStart);

        // End (bottom right)
        M5.Lcd.setCursor(W - M5.Lcd.textWidth(bufEnd) - 2, H - footerH + 2);
        M5.Lcd.printf("%s", bufEnd);

        // Graph area 
        M5.Lcd.fillRect(0, graphY, W, graphH, BACKGROUND_COLOR);
        M5.Lcd.drawFastVLine(midX, graphY, graphH, RECT_COLOR_DARK);
    }

    if (rowCount <= 1) return;
    if (rowIndex < 0) rowIndex = 0;
    if (rowIndex > rowCount - 1) rowIndex = rowCount - 1;

    // Map rowIndex to Y
    int y = graphY + (int)((int64_t)rowIndex * (graphH - 1) / (rowCount - 1));

    // Clear only this scan line
    M5.Lcd.drawFastHLine(0, y, W, BACKGROUND_COLOR);

    // Restore center pixel
    M5.Lcd.drawPixel(midX, y, RECT_COLOR_DARK);

    // Draw energy bar
    if (barPixels > 0) {
        int x0 = midX - barPixels;
        int w  = barPixels * 2;

        if (x0 < 0) { w += x0; x0 = 0; }
        if (x0 + w > W) w = W - x0;

        if (w > 0) {
            M5.Lcd.drawFastHLine(x0, y, w, PRIMARY_COLOR);
        }
    }
}

#endif
