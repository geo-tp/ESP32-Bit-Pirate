#include <unity.h>
#include "Services/PinService.h"

namespace pin_service_tests {
void test_release_all_outputs_without_skipping_or_touching_other_pins() {
    fake_gpio::reset();
    PinService service;
    fake_gpio::modes[19] = OUTPUT; // Reserved USB pin, never acquired by this service.
    service.setOutput(1);
    service.setHigh(2);
    service.setLow(3);
    service.setHigh(4);
    service.setInput(2); // Erase from the middle before releasing the rest.
    service.release();
    for (uint8_t pin : {1, 2, 3, 4}) TEST_ASSERT_EQUAL(INPUT, fake_gpio::modes[pin]);
    TEST_ASSERT_EQUAL(OUTPUT, fake_gpio::modes[19]);
    const auto calls = fake_gpio::modeCalls;
    service.release();
    TEST_ASSERT_EQUAL_UINT32(calls, fake_gpio::modeCalls);
}

void test_release_detaches_every_pwm_channel_and_servo() {
    fake_gpio::reset();
    PinService service;
    TEST_ASSERT_TRUE(service.setupPwm(1, 1000, 50));
    TEST_ASSERT_TRUE(service.setupPwm(2, 1000, 50));
    TEST_ASSERT_TRUE(service.setServoAngle(3, 90));
    service.release();
    for (uint8_t pin : {1, 2, 3}) {
        TEST_ASSERT_FALSE(fake_gpio::attached[pin]);
        TEST_ASSERT_EQUAL(INPUT, fake_gpio::modes[pin]);
    }
    TEST_ASSERT_EQUAL_UINT32(3, fake_gpio::detachCalls);
    service.release();
    TEST_ASSERT_EQUAL_UINT32(3, fake_gpio::detachCalls);
}

void test_release_disables_pulls_but_preserves_user_preferences() {
    fake_gpio::reset();
    PinService service;
    service.setInputPullup(4); service.setInputPullDown(5);
    service.release();
    TEST_ASSERT_EQUAL(INPUT, fake_gpio::modes[4]);
    TEST_ASSERT_EQUAL(INPUT, fake_gpio::modes[5]);
    TEST_ASSERT_EQUAL(IPinService::PULL_UP, service.getPullType(4));
    TEST_ASSERT_EQUAL(IPinService::PULL_DOWN, service.getPullType(5));
    service.restorePulls();
    TEST_ASSERT_EQUAL(INPUT_PULLUP, fake_gpio::modes[4]);
    TEST_ASSERT_EQUAL(INPUT_PULLDOWN, fake_gpio::modes[5]);
    service.release();
    TEST_ASSERT_EQUAL(INPUT, fake_gpio::modes[4]);
    TEST_ASSERT_EQUAL(INPUT, fake_gpio::modes[5]);
}

void test_input_and_analog_changes_detach_pwm() {
    fake_gpio::reset();
    PinService service;
    service.setupPwm(1, 1000, 50); service.setInputPullup(1);
    service.setupPwm(2, 1000, 50); service.readAnalog(2);
    TEST_ASSERT_FALSE(fake_gpio::attached[1]);
    TEST_ASSERT_FALSE(fake_gpio::attached[2]);
    TEST_ASSERT_EQUAL(IPinService::NOPULL, service.getPullType(2));
    service.release();
    TEST_ASSERT_EQUAL_UINT32(2, fake_gpio::detachCalls);
}

void test_failed_pwm_and_servo_do_not_leak_channels() {
    fake_gpio::reset();
    PinService service;
    fake_gpio::writeSucceeds = false;
    TEST_ASSERT_FALSE(service.setupPwm(1, 1000, 50));
    TEST_ASSERT_FALSE(service.setServoAngle(2, 90));
    TEST_ASSERT_FALSE(fake_gpio::attached[1]);
    TEST_ASSERT_FALSE(fake_gpio::attached[2]);
    TEST_ASSERT_EQUAL_UINT32(2, fake_gpio::detachCalls);
    fake_gpio::attachSucceeds = false;
    TEST_ASSERT_FALSE(service.setServoAngle(3, 90));
    TEST_ASSERT_EQUAL_UINT32(2, fake_gpio::writeCalls);
}

void test_capture_input_buffer_does_not_change_pulls_or_outputs() {
    fake_gpio::reset();
    PinService service;
    service.setInputPullup(4);
    fake_gpio::inputEnabled[4] = false;
    const bool previous = service.setInputEnabled(4, true);
    TEST_ASSERT_FALSE(previous);
    TEST_ASSERT_TRUE(fake_gpio::inputEnabled[4]);
    TEST_ASSERT_EQUAL(INPUT_PULLUP, fake_gpio::modes[4]);
    service.setInputEnabled(4, previous);
    TEST_ASSERT_FALSE(fake_gpio::inputEnabled[4]);
    TEST_ASSERT_EQUAL(IPinService::PULL_UP, service.getPullType(4));
}
}

void runPinServiceTests() {
    using namespace pin_service_tests;
    RUN_TEST(test_capture_input_buffer_does_not_change_pulls_or_outputs);
    RUN_TEST(test_release_all_outputs_without_skipping_or_touching_other_pins);
    RUN_TEST(test_release_detaches_every_pwm_channel_and_servo);
    RUN_TEST(test_release_disables_pulls_but_preserves_user_preferences);
    RUN_TEST(test_input_and_analog_changes_detach_pwm);
    RUN_TEST(test_failed_pwm_and_servo_do_not_leak_channels);
}
