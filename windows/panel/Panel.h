#pragma once
#include <windows.h>
#include "UiLifecycle.h"

namespace tv {
enum class PanelAction { open, manualUpdate, silentUpdate, guide };
extern UiLifecycle ui;
void showPanel(PanelAction action);
void destroyPanel();
bool changingService();
void runUiLoop();
}
