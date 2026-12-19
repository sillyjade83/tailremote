#include "UiLifecycle.h"
#include <cstdio>
#include <cstdlib>

#define CHECK(cond) do { if (!(cond)) { std::fprintf(stderr, "UI check failed at %d\n", __LINE__); std::abort(); } } while (0)

struct FakeUi {
    tv::UiLifecycle ui;
    bool visible = true, window = true, icon = true;
    int confirmations = 0, code = -1;
    void close() {
        if (ui.quitting()) window = false;
        visible = false;
    }
    void shutdown() {
        ui.shutdown([&] { CHECK(icon); close(); },
                    [&] { CHECK(!window && code == -1); icon = false; },
                    [&](int result) { CHECK(!icon && !window); code = result; });
    }
    void quit(bool active, bool yes) {
        ui.requestQuit([&] {
            if (!active) return true;
            ++confirmations;
            CHECK(!ui.accepting() && !ui.quitting());
            // A nested menu command must not open another prompt.
            ui.requestQuit([] { std::abort(); return true; }, [] { std::abort(); });
            return yes;
        }, [&] { shutdown(); });
    }
};

int main() {
    for (int hide = 0; hide < 2; ++hide) {
        FakeUi app;
        if (hide) app.close();
        CHECK(app.window && app.icon && app.ui.accepting());
        app.quit(true, false);
        CHECK(app.visible == !hide && app.window && app.icon && app.code == -1);
        CHECK(app.ui.accepting() && app.confirmations == 1);
        app.quit(true, true);
        CHECK(!app.visible && !app.icon && !app.window && app.code == 0);
        CHECK(app.confirmations == 2 && app.ui.quitting());
        app.quit(true, false);
        CHECK(app.confirmations == 2);
    }
    FakeUi idle;
    idle.quit(false, false);
    CHECK(idle.confirmations == 0 && idle.code == 0);
    FakeUi external;
    external.ui.requestQuit([&] { external.shutdown(); return false; }, [] { std::abort(); });
    CHECK(external.ui.quitting() && external.code == 0);
    std::puts("UI shutdown checks passed");
}
