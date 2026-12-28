import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

/**
 * GNOME Shell tắt cả lớp cửa sổ nổi (top_window_group) khi vào Overview, kéo theo cửa sổ mèo.
 * Extension bật lại lớp đó nếu mèo đang chạy, và báo cho ứng dụng biết để giữ dấu chân.
 */
export default class MiuCursorExtension extends Extension {
    enable() {
        this._shown = false;
        this._injections = new InjectionManager();
        const refresh = () => this._refresh();
        this._injections.overrideMethod(Main.layoutManager.constructor.prototype, '_updateVisibility',
            original => function () {
                original.call(this);
                refresh();
            });
        this._refresh();
    }

    disable() {
        this._injections.clear();
        this._injections = null;
        // Trả lại đúng trạng thái mặc định của Shell
        Main.layoutManager._updateVisibility();
        this._announce(false);
    }

    _refresh() {
        const inOverview = Main.sessionMode.hasWindows && Main.layoutManager._inOverview;
        const cat = global.top_window_group.get_children()
            .some(actor => actor.meta_window?.title?.startsWith('miu-'));
        const show = inOverview && cat;
        if (show)
            global.top_window_group.visible = true;
        this._announce(show);
    }

    _announce(shown) {
        if (shown === this._shown)
            return;
        this._shown = shown;
        Gio.DBus.session.emit_signal(null, '/com/nham/MiuCursor', 'com.nham.MiuCursor.Shell', 'OverviewShown',
            new GLib.Variant('(b)', [shown]));
    }
}
