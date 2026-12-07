#include "webcc/core/format.h"
#include "webcc/core/function.h"
#include "webcc/core/optional.h"
#include "webcc/core/string.h"
#include "webcc/core/string_view.h"
#include "webcc/core/unique_ptr.h"
#include "framework.h"

namespace
{
    struct Tracked
    {
        int value;
        int *destructions;

        Tracked(int value, int &destructions) : value(value), destructions(&destructions) {}
        ~Tracked() { ++*destructions; }
    };
}

TEST(string_copy_and_move_preserve_value)
{
    webcc::string original("webcc");
    webcc::string copied(original);
    webcc::string assigned("old");
    assigned = original;
    CHECK(copied == original);
    CHECK(assigned == original);

    original += " tools";
    CHECK(copied == "webcc");
    CHECK(assigned == "webcc");

    webcc::string moved(webcc::move(original));
    CHECK(moved == "webcc tools");
    CHECK(original.empty());
    assigned = webcc::move(moved);
    CHECK(assigned == "webcc tools");
    CHECK(moved.empty());
}

TEST(string_view_equality_uses_the_full_length)
{
    const char first[] = {'a', '\0', 'b'};
    const char equal[] = {'a', '\0', 'b'};
    const char different[] = {'a', '\0', 'c'};
    webcc::string_view view(first, 3);

    CHECK(view == webcc::string_view(equal, 3));
    CHECK(view != webcc::string_view(different, 3));
    CHECK(view != webcc::string_view(first, 2));
    CHECK(webcc::string_view() == webcc::string_view(""));
}

TEST(optional_destroys_replaced_reset_and_remaining_values)
{
    int destructions = 0;
    Tracked first(7, destructions);
    Tracked second(12, destructions);
    {
        webcc::optional<Tracked> value;
        CHECK(!value.has_value());
        value.construct(first);
        CHECK(value.has_value() && value->value == 7);
        value.construct(second);
        CHECK_EQ(destructions, 1);
        CHECK(value.has_value() && (*value).value == 12);

        value.reset();
        value.reset();
        CHECK(!value.has_value());
        CHECK_EQ(destructions, 2);
        value.construct(first);
    }
    CHECK_EQ(destructions, 3);
}

TEST(unique_ptr_move_release_and_reset_have_single_ownership)
{
    int destructions = 0;
    auto original = webcc::make_unique<Tracked>(7, destructions);
    auto moved = webcc::move(original);
    CHECK(!original);
    CHECK(moved && moved->value == 7);

    auto owner = webcc::make_unique<Tracked>(12, destructions);
    owner = webcc::move(moved);
    CHECK(!moved);
    CHECK_EQ(destructions, 1);

    auto *released = owner.release();
    CHECK(!owner);
    CHECK_EQ(destructions, 1);
    CHECK(released != nullptr && released->value == 7);
    owner.reset(released);
    owner.reset();
    CHECK(!owner);
    CHECK_EQ(destructions, 2);
}

TEST(function_invokes_and_copies_a_stateful_callable)
{
    const webcc::function<int(int)> original = [sum = 0](int value) mutable {
        return sum += value;
    };
    CHECK_EQ(original(3), 3);
    auto copied = original;
    CHECK_EQ(original(2), 5);
    CHECK_EQ(copied(7), 10);
    auto moved = webcc::move(copied);
    CHECK(!copied);
    CHECK_EQ(moved(1), 11);
}

TEST(hybrid_formatter_preserves_output_when_growing_off_the_stack)
{
    webcc::hybrid_formatter<8> output;
    output << "abc";
    CHECK(!output.on_heap());
    output << ":" << webcc::string_view("success", 4) << ":" << -15;
    CHECK(output.on_heap());
    CHECK_EQ(webcc::string_view(output.c_str()).size(), output.length());
    CHECK(webcc::string_view(output.c_str()) == webcc::string_view("abc:succ:-15"));
}
